import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { Block } from '../../engine/analysis'
import { treemap, type ChipLink, type ChipModel, type ChipPin } from '../../engine/chip'

/** What the scene shows on top of the model. Everything here is computed by the engine; the scene only draws it. */
export interface ChipLook {
  mode: 'activity' | 'heat'
  heat: Map<string, number>
  /** Blocks or pins with a problem. */
  marks: Map<string, 'error' | 'warning'>
  /** Connections that changed in the current cycle, with the order in which they fire. */
  pulses: Map<ChipLink, number>
  /** Blocks whose output changed in the current cycle. */
  active: Set<string>
  selected?: string
  high: Set<string>
}
export interface ChipEvents { onSelect(id: string | undefined): void; onOpen(id: string): void; onHover(id: string | undefined): void }

const DIE = 12, PACKAGE = 18.5, TOP = 1.1
const colors = { module: 0x14805f, register: 0x3a5bd0, memory: 0x7a52b8, logic: 0x4f6f64, error: 0x8a1c14 }
const copper = new THREE.Color(0xff8a1f), red = new THREE.Color(0xff2a17), amber = new THREE.Color(0xffc02e), dark = new THREE.Color(0x000000)
const ramp = [0x12305e, 0x1b6fa8, 0x2fb98a, 0xffc83a, 0xff6a1a, 0xff1f0f].map(c => new THREE.Color(c))
/** 0 = cold blue, 1 = the 100% mark (orange), above = red. */
export function heatColor(value: number): THREE.Color {
  const at = Math.max(0, Math.min(1, value / 1.25)) * (ramp.length - 1), i = Math.min(ramp.length - 2, Math.floor(at))
  return ramp[i].clone().lerp(ramp[i + 1], at - i)
}

function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  draw(canvas.getContext('2d')!)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}
/** Repeatable pseudo-random numbers, so a design always looks the same. */
function randomFrom(text: string) {
  let seed = 7
  for (const ch of text) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) | 0
  return () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) / 0x7fffff }
}
/** Top face of a block: rows of cells whose pattern depends on what the block is, plus its name. */
function blockTexture(block: Block, w: number, h: number): THREE.CanvasTexture {
  const scale = 88, width = Math.max(48, Math.round(w * scale)), height = Math.max(48, Math.round(h * scale)), random = randomFrom(block.id)
  return canvasTexture(width, height, ctx => {
    ctx.fillStyle = '#9aa5a1'
    ctx.fillRect(0, 0, width, height)
    const cell = block.kind === 'memory' ? 11 : block.kind === 'register' ? 16 : 9
    for (let y = 5; y < height - 5; y += cell) for (let x = 5; x < width - 5;) {
      const length = block.kind === 'memory' ? cell - 3 : block.kind === 'register' ? 24 : 5 + Math.floor(random() * 26), shade = 120 + Math.floor(random() * 100)
      ctx.fillStyle = `rgb(${shade},${shade + 8},${shade + 4})`
      ctx.fillRect(x, y, Math.min(length, width - 5 - x), cell - 3)
      x += length + 3
    }
    ctx.strokeStyle = 'rgba(255,255,255,.75)'
    ctx.lineWidth = 3
    ctx.strokeRect(2, 2, width - 4, height - 4)
    const name = block.label, size = Math.min(62, (width - 26) / (name.length * 0.62), height * 0.42)
    if (size < 11) return
    ctx.font = `600 ${size}px "IBM Plex Mono", monospace`
    const textWidth = ctx.measureText(name).width
    ctx.fillStyle = 'rgba(4,16,13,.84)'
    ctx.fillRect(8, 8, textWidth + 18, size * 1.35)
    ctx.fillStyle = '#fff'
    ctx.textBaseline = 'middle'
    ctx.fillText(name, 17, 8 + size * 0.7)
  })
}
function labelSprite(text: string, color = '#e9f6f0', height = 0.62): THREE.Sprite {
  const texture = canvasTexture(Math.ceil(text.length * 25 + 24), 54, ctx => {
    ctx.font = '600 40px "IBM Plex Mono", monospace'
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillText(text, ctx.canvas.width / 2, 29)
  })
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }))
  sprite.scale.set((height * texture.image.width) / texture.image.height, height, 1)
  return sprite
}

interface BlockBody { block: Block; mesh: THREE.Mesh; material: THREE.MeshStandardMaterial; center: THREE.Vector3; size: THREE.Vector2; flash: number; beacon: THREE.Mesh }
interface PinBody { pin: ChipPin; lead: THREE.Mesh; material: THREE.MeshStandardMaterial; center: THREE.Vector3 }
interface LinkBody { link: ChipLink; line: THREE.Mesh; material: THREE.MeshBasicMaterial; curve: THREE.Curve<THREE.Vector3>; spark: THREE.Mesh; start: number }

const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Interactive model of a packaged chip: board, package with leads, lid, die and the design's blocks on it. */
export class ChipScene {
  readonly renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200)
  private controls: OrbitControls
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private board = new THREE.Group()
  private body = new THREE.Group()
  private lid = new THREE.Group()
  private die = new THREE.Group()
  private content = new THREE.Group()
  private boardText = new THREE.Group()
  private blocks = new Map<string, BlockBody>()
  private pins = new Map<string, PinBody>()
  private links: LinkBody[] = []
  private look: ChipLook = { mode: 'activity', heat: new Map(), marks: new Map(), pulses: new Map(), active: new Set(), high: new Set() }
  private lidOpen = 0
  private lidTarget = 0
  private spread = 0
  private spreadTarget = 0
  private flight?: { from: THREE.Vector3; to: THREE.Vector3; target: THREE.Vector3; targetTo: THREE.Vector3; start: number }
  private now = 0
  private last = performance.now()
  private frame = 0
  private observer: ResizeObserver
  private hovered?: string
  private pressed?: { x: number; y: number }

  constructor(private host: HTMLElement, private events: ChipEvents, options: { title: string; decorative?: boolean }) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    host.appendChild(this.renderer.domElement)

    this.scene.background = new THREE.Color(0x07120f)
    this.scene.fog = new THREE.Fog(0x07120f, 46, 92)
    const pmrem = new THREE.PMREMGenerator(this.renderer), room = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(room, 0.04).texture
    this.scene.environmentIntensity = 0.5
    room.dispose()
    pmrem.dispose()
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.1)
    sun.position.set(-11, 22, 9)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 4, far: 60 })
    sun.shadow.bias = -0.0005
    sun.shadow.normalBias = 0.03
    const rim = new THREE.DirectionalLight(0x5fa8ff, 0.8)
    rim.position.set(14, 9, -16)
    this.scene.add(sun, rim, this.board, this.body, this.die, this.lid)
    this.die.add(this.content)
    this.board.add(this.boardText)

    this.camera.position.set(13, 26, 30)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 11, maxDistance: 60, maxPolarAngle: Math.PI * 0.47, autoRotateSpeed: 0.7 })
    this.controls.target.set(0, 0, options.decorative ? 0 : 1.9)
    if (options.decorative) {
      this.controls.enabled = false
      this.controls.autoRotate = !still
      this.camera.position.set(10, 15, 21)
      this.renderer.domElement.style.pointerEvents = 'none'
    }

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.5, 0.92)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    this.buildStage(options.title)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.resize()
    const canvas = this.renderer.domElement
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointerup', this.onUp)
    canvas.addEventListener('dblclick', this.onDouble)
    canvas.addEventListener('pointerleave', this.onLeave)
    this.tick()
  }

  // ---------- static parts ----------
  private buildStage(title: string) {
    const random = randomFrom('board')
    const boardMap = canvasTexture(2048, 1536, ctx => {
      ctx.fillStyle = '#0b4a37'
      ctx.fillRect(0, 0, 2048, 1536)
      ctx.lineWidth = 5
      ctx.strokeStyle = '#146b50'
      for (let side = 0; side < 4; side++) for (let i = 0; i < 26; i++) {
        const along = -470 + i * 37.6, out = 540, reach = 180 + random() * 340, bend = (i - 12.5) * 13
        const at = (u: number, v: number): [number, number] => side === 0 ? [1024 + u, 768 - v] : side === 1 ? [1024 + u, 768 + v] : side === 2 ? [1024 - v, 768 + u] : [1024 + v, 768 + u]
        ctx.beginPath()
        ctx.moveTo(...at(along, out - 30))
        ctx.lineTo(...at(along, out + 30))
        ctx.lineTo(...at(along + bend, out + 30 + Math.abs(bend)))
        ctx.lineTo(...at(along + bend, out + 30 + Math.abs(bend) + reach))
        ctx.stroke()
        const [x, y] = at(along + bend, out + 30 + Math.abs(bend) + reach)
        ctx.beginPath()
        ctx.arc(x, y, 9, 0, 7)
        ctx.fillStyle = '#c99a4a'
        ctx.fill()
      }
    })
    const pcb = new THREE.Mesh(new RoundedBoxGeometry(38, 0.6, 28.5, 3, 0.25), [0, 1, 2, 3, 4, 5].map(i => new THREE.MeshStandardMaterial(i === 2 ? { map: boardMap, roughness: 0.55, metalness: 0.15 } : { color: 0x0a3b2c, roughness: 0.7 })))
    pcb.position.y = -0.9
    pcb.receiveShadow = true
    this.board.add(pcb)
    // Small parts around the package, only for scale.
    const chipCap = new RoundedBoxGeometry(1.1, 0.5, 0.6, 2, 0.06), cap = new THREE.CylinderGeometry(0.75, 0.75, 1.6, 28)
    for (let i = 0; i < 26; i++) {
      const left = random() < 0.5, x = (left ? -1 : 1) * (13.2 + random() * 4.2), z = (random() < 0.5 ? -1 : 1) * (9.6 + random() * 3) // the middle stays free for pin names
      if ([...this.board.children].some(c => c !== pcb && Math.hypot(c.position.x - x, c.position.z - z) < 2)) continue
      const tall = random() < 0.16, part = new THREE.Mesh(tall ? cap : chipCap, new THREE.MeshStandardMaterial(tall ? { color: 0xaab4b8, metalness: 0.9, roughness: 0.3 } : { color: random() < 0.5 ? 0x9a7b54 : 0x1b1f22, roughness: 0.5 }))
      part.position.set(x, tall ? 0.2 : -0.35, z)
      part.rotation.y = random() < 0.5 ? 0 : Math.PI / 2
      part.castShadow = part.receiveShadow = true
      this.board.add(part)
    }

    // Package: a plastic frame around an open cavity, with gull-wing leads.
    const plastic = new THREE.MeshStandardMaterial({ color: 0x15191b, roughness: 0.62, metalness: 0.1 }), wall = (PACKAGE - DIE - 2.6) / 2
    const base = new THREE.Mesh(new RoundedBoxGeometry(PACKAGE, 0.7, PACKAGE, 3, 0.15), plastic)
    base.position.y = -0.1
    this.body.add(base)
    for (const [x, z, w, d] of [[0, 1, PACKAGE, wall], [0, -1, PACKAGE, wall], [1, 0, wall, PACKAGE], [-1, 0, wall, PACKAGE]]) {
      const part = new THREE.Mesh(new RoundedBoxGeometry(w, 1.3, d, 3, 0.16), plastic)
      part.position.set(x * (PACKAGE - wall) / 2, 0.65, z * (PACKAGE - wall) / 2)
      this.body.add(part)
    }
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 1, roughness: 0.28 }), perSide = 18
    const lead = (geometry: THREE.BufferGeometry, offset: number, y: number) => {
      const mesh = new THREE.InstancedMesh(geometry, gold, perSide * 4), dummy = new THREE.Object3D()
      for (let side = 0; side < 4; side++) for (let i = 0; i < perSide; i++) {
        const angle = (side * Math.PI) / 2, along = (i - (perSide - 1) / 2) * 0.94, out = PACKAGE / 2 + offset
        dummy.position.set(Math.cos(angle) * along + Math.sin(angle) * out, y, -Math.sin(angle) * along + Math.cos(angle) * out)
        dummy.rotation.y = angle
        dummy.updateMatrix()
        mesh.setMatrixAt(side * perSide + i, dummy.matrix)
      }
      mesh.castShadow = true
      this.body.add(mesh)
    }
    lead(new THREE.BoxGeometry(0.42, 0.12, 0.8), 0.36, 0.1)
    lead(new THREE.BoxGeometry(0.42, 0.68, 0.12), 0.76, -0.2)
    lead(new THREE.BoxGeometry(0.42, 0.12, 0.8), 1.1, -0.52)

    // Silicon with the rainbow sheen of a real wafer.
    const silicon = new THREE.Mesh(new RoundedBoxGeometry(DIE + 1.1, 0.5, DIE + 1.1, 2, 0.06), new THREE.MeshPhysicalMaterial({ color: 0x2b3340, metalness: 0.85, roughness: 0.24, iridescence: 1, iridescenceIOR: 1.9, iridescenceThicknessRange: [180, 620] }))
    silicon.position.y = 0.55
    this.die.add(silicon)
    const wires = new THREE.MeshStandardMaterial({ color: 0xffd27a, metalness: 1, roughness: 0.25 })
    for (let side = 0; side < 4; side++) for (let i = 0; i < 14; i++) {
      const along = (i - 6.5) * 0.88, inner = DIE / 2 + 0.4, outer = DIE / 2 + 1.55, angle = (side * Math.PI) / 2
      const at = (u: number, y: number, v: number) => new THREE.Vector3(Math.cos(angle) * u + Math.sin(angle) * v, y, -Math.sin(angle) * u + Math.cos(angle) * v)
      this.die.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(at(along, 0.8, inner), at(along, 1.75, (inner + outer) / 2), at(along * 1.04, 1.3, outer)), 10, 0.035, 5), wires))
    }

    // Metal lid with the design's name engraved.
    const face = canvasTexture(1024, 1024, ctx => {
      ctx.fillStyle = '#b9c1c4'
      ctx.fillRect(0, 0, 1024, 1024)
      for (let y = 0; y < 1024; y += 2) { const shade = 178 + Math.floor(random() * 22); ctx.fillStyle = `rgba(${shade},${shade + 5},${shade + 7},.5)`; ctx.fillRect(0, y, 1024, 1) }
      ctx.fillStyle = '#39454a'
      ctx.textAlign = 'center'
      ctx.font = `600 ${Math.min(132, 900 / Math.max(4, title.length * 0.6))}px "IBM Plex Mono", monospace`
      ctx.fillText(title, 512, 520)
      ctx.font = '400 42px "IBM Plex Mono", monospace'
      ctx.fillText('CHIP STUDIO', 512, 610)
      ctx.beginPath()
      ctx.arc(110, 110, 22, 0, 7)
      ctx.fill()
    })
    const metal = new THREE.MeshStandardMaterial({ color: 0xc9d1d4, metalness: 1, roughness: 0.34 }), top = new THREE.MeshStandardMaterial({ map: face, metalness: 0.92, roughness: 0.36 })
    const plate = new THREE.Mesh(new RoundedBoxGeometry(PACKAGE - 1.6, 0.6, PACKAGE - 1.6, 4, 0.2), [metal, metal, top, metal, metal, metal])
    plate.castShadow = true
    this.lid.add(plate)
    this.body.traverse(o => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true })
    silicon.receiveShadow = true
  }

  // ---------- design ----------
  setModel(model: ChipModel) {
    this.clear(this.content)
    this.clear(this.boardText)
    this.blocks.clear()
    this.pins.clear()
    this.links = []
    const total = model.blocks.reduce((s, b) => s + b.gates, 0) || 1
    const items = model.blocks.map(block => ({ block, weight: Math.max(block.gates, total * (block.kind === 'error' ? 0.12 : 0.018)) })).sort((a, b) => b.weight - a.weight)
    for (const { item: { block }, rect } of treemap(items, { x: -DIE / 2, y: -DIE / 2, w: DIE, h: DIE })) {
      const gap = Math.min(0.17, rect.w * 0.14, rect.h * 0.14), w = rect.w - gap * 2, h = rect.h - gap * 2, height = block.kind === 'module' ? 0.62 : block.kind === 'memory' ? 0.52 : 0.4
      const map = blockTexture(block, w, h), material = new THREE.MeshStandardMaterial({ map, emissiveMap: map, color: colors[block.kind], roughness: 0.42, metalness: 0.35, emissive: 0x000000 })
      material.color.multiplyScalar(1.5)
      const side = new THREE.MeshStandardMaterial({ color: colors[block.kind], roughness: 0.5, metalness: 0.4, emissive: 0x000000 })
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, height, h, 2, Math.min(0.07, w / 5, h / 5)), [side, side, material, side, side, side])
      const center = new THREE.Vector3(rect.x + rect.w / 2, TOP - 0.3 + height / 2, rect.y + rect.h / 2)
      mesh.position.copy(center)
      mesh.castShadow = mesh.receiveShadow = true
      mesh.userData.id = block.id
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(w, h) * 0.3, Math.min(w, h) * 0.42, 7, 28, 1, true), new THREE.MeshBasicMaterial({ color: red, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, alphaMap: this.fade() }))
      beacon.position.set(center.x, center.y + 3.6, center.z)
      beacon.visible = false
      this.content.add(mesh, beacon)
      this.blocks.set(block.id, { block, mesh, material, center, size: new THREE.Vector2(w, h), flash: 0, beacon })
    }
    for (const side of ['input', 'output'] as const) {
      const list = model.pins.filter(p => p.side === side)
      list.forEach((pin, i) => {
        const z = list.length === 1 ? 0 : -7.2 + (14.4 * i) / (list.length - 1), sign = side === 'input' ? -1 : 1
        const material = new THREE.MeshStandardMaterial({ color: 0xe3ad48, metalness: 0.9, roughness: 0.3, emissive: 0x000000 }), leadMesh = new THREE.Mesh(new RoundedBoxGeometry(2.1, 0.3, 0.66, 2, 0.08), material)
        leadMesh.position.set(sign * (PACKAGE / 2 + 1.05), 0.02, z)
        leadMesh.userData.id = pin.id
        const label = labelSprite(pin.width > 1 ? `${pin.name}[${pin.width}]` : pin.name)
        label.position.set(sign * (PACKAGE / 2 + 2.5 + label.scale.x / 2), 0.35, z)
        label.userData.id = pin.id
        this.boardText.add(leadMesh, label)
        this.pins.set(pin.id, { pin, lead: leadMesh, material, center: new THREE.Vector3(sign * (PACKAGE / 2 + 0.2), 0.4, z) })
      })
    }
    const anchor = (id: string) => { const block = this.blocks.get(id); return block ? new THREE.Vector3(block.center.x, TOP + 0.28, block.center.z) : this.pins.get(id)?.center.clone() }
    for (const link of model.links) {
      const from = anchor(link.from), to = anchor(link.to)
      if (!from || !to) continue
      const distance = from.distanceTo(to), middle = from.clone().lerp(to, 0.5)
      middle.y = TOP + 0.7 + distance * 0.28
      // Opposite directions between the same blocks bow to different sides.
      middle.add(new THREE.Vector3(to.z - from.z, 0, from.x - to.x).normalize().multiplyScalar(0.45))
      const curve = new THREE.QuadraticBezierCurve3(from, middle, to), material = new THREE.MeshBasicMaterial({ color: 0x8fd6bd, transparent: true, opacity: 0.1, depthWrite: false })
      const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, link.width > 1 ? 0.045 : 0.025, 6), material)
      const spark = new THREE.Mesh(new THREE.SphereGeometry(link.width > 1 ? 0.2 : 0.14, 14, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa23a).multiplyScalar(2.2) }))
      spark.visible = false
      this.content.add(line, spark)
      this.links.push({ link, line, material, curve, spark, start: -1 })
    }
    this.applyLook()
  }
  private fadeMap?: THREE.CanvasTexture
  private fade() {
    return this.fadeMap ??= canvasTexture(4, 128, ctx => { const g = ctx.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff'); ctx.fillStyle = g; ctx.fillRect(0, 0, 4, 128) })
  }

  /** `restart` launches the pulses of a new clock cycle. */
  setLook(look: ChipLook, restart: boolean) {
    this.look = look
    const now = this.now
    if (restart) {
      for (const body of this.links) { const order = look.pulses.get(body.link); body.start = order === undefined || still ? -1 : now + order * 0.16 }
      for (const [id, body] of this.blocks) if (look.active.has(id)) body.flash = 1
    }
    this.applyLook()
  }
  private applyLook() {
    const { mode, heat, high, pulses, selected, marks } = this.look
    for (const [id, body] of this.blocks) {
      const base = new THREE.Color(colors[body.block.kind]), mark = marks.get(id)
      const tint = mark === 'error' ? new THREE.Color(0xc01408) : mode === 'heat' ? heatColor(heat.get(id) ?? 0) : mark ? new THREE.Color(0xb98410) : base
      const [side] = body.mesh.material as THREE.MeshStandardMaterial[]
      body.material.color.copy(tint).multiplyScalar(mode === 'heat' ? 1.25 : 1.5)
      side.color.copy(tint)
    }
    for (const { pin, material } of this.pins.values()) material.userData.high = high.has(pin.id)
    for (const { link, material } of this.links) {
      const near = selected !== undefined && (link.from === selected || link.to === selected), live = pulses.has(link)
      material.color.set(near ? 0x8fb4ff : live ? 0xffa23a : 0x8fd6bd)
      material.opacity = near ? 0.85 : live ? 0.42 : selected ? 0.03 : 0.1
    }
  }

  // ---------- controls used by the interface ----------
  setLid(open: boolean, immediately = false) { this.lidTarget = open ? 1 : 0; if (immediately || still) this.lidOpen = this.lidTarget }
  setSpread(apart: boolean) { this.spreadTarget = apart ? 1 : 0; if (still) this.spread = this.spreadTarget }
  home() { this.fly(new THREE.Vector3(13, 26, 30), new THREE.Vector3(0, this.spreadTarget * 2.6, 1.9)) }
  focus(id: string) {
    const center = this.blocks.get(id)?.center ?? this.pins.get(id)?.center
    if (!center) return
    const target = center.clone().add(new THREE.Vector3(0, this.spreadTarget * 4.5, 0)), direction = this.camera.position.clone().sub(this.controls.target).normalize()
    this.fly(target.clone().add(direction.multiplyScalar(19)), target)
  }
  private fly(to: THREE.Vector3, targetTo: THREE.Vector3) {
    if (still) { this.camera.position.copy(to); this.controls.target.copy(targetTo); return }
    this.flight = { from: this.camera.position.clone(), to, target: this.controls.target.clone(), targetTo, start: this.now }
  }

  // ---------- pointer ----------
  private pick(event: PointerEvent | MouseEvent): string | undefined {
    const box = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1), this.camera)
    const solid = [...[...this.blocks.values()].map(b => b.mesh), ...this.boardText.children, ...(this.lidOpen < 0.5 ? this.lid.children : [])]
    return ray.intersectObjects(solid, false)[0]?.object.userData.id as string | undefined
  }
  private onMove = (event: PointerEvent) => {
    if (event.buttons) return
    const id = this.pick(event)
    this.renderer.domElement.style.cursor = id ? 'pointer' : 'grab'
    if (id !== this.hovered) { this.hovered = id; this.events.onHover(id) }
  }
  private onDown = (event: PointerEvent) => { this.pressed = { x: event.clientX, y: event.clientY }; this.flight = undefined }
  private onUp = (event: PointerEvent) => { if (this.pressed && Math.hypot(event.clientX - this.pressed.x, event.clientY - this.pressed.y) < 5) this.events.onSelect(this.pick(event)) }
  private onDouble = (event: MouseEvent) => { const id = this.pick(event); if (id) this.events.onOpen(id) }
  private onLeave = () => { if (this.hovered) { this.hovered = undefined; this.events.onHover(undefined) } }
  /** Position of a block or pin in canvas pixels, for tests and HTML overlays. */
  screenPosition(id: string): { x: number; y: number } | undefined {
    const body = this.blocks.get(id)?.mesh ?? this.pins.get(id)?.lead
    if (!body) return undefined
    const p = body.getWorldPosition(new THREE.Vector3()).project(this.camera), { clientWidth, clientHeight } = this.host
    return { x: ((p.x + 1) / 2) * clientWidth, y: ((1 - p.y) / 2) * clientHeight }
  }

  // ---------- frame ----------
  private tick = () => {
    this.frame = requestAnimationFrame(this.tick)
    const time = performance.now(), delta = Math.min(0.05, (time - this.last) / 1000), now = this.now += delta, ease = 1 - Math.exp(-delta * 4.5)
    this.last = time
    // A short pause on the closed chip, then a constant-speed lift.
    if (now > 0.5) this.lidOpen = Math.max(0, Math.min(1, this.lidOpen + Math.sign(this.lidTarget - this.lidOpen) * Math.min(Math.abs(this.lidTarget - this.lidOpen), delta / 1.3)))
    const open = this.lidOpen * this.lidOpen * (3 - 2 * this.lidOpen)
    this.spread += (this.spreadTarget - this.spread) * ease
    this.lid.position.set(open * 1.5, 1.6 + open * 13, -open * 7)
    this.lid.rotation.set(-open * 0.9, 0, open * 0.18)
    this.lid.visible = this.lidOpen < 0.999
    for (const material of (this.lid.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial[]) { material.transparent = this.lidOpen > 0.02; material.opacity = 1 - Math.max(0, this.lidOpen - 0.45) / 0.55 }
    this.die.position.y = this.spread * 4.5
    this.body.position.y = this.spread * 1.6
    if (this.flight) {
      const k = Math.min(1, (now - this.flight.start) / 0.9), s = k * k * (3 - 2 * k)
      this.camera.position.lerpVectors(this.flight.from, this.flight.to, s)
      this.controls.target.lerpVectors(this.flight.target, this.flight.targetTo, s)
      if (k === 1) this.flight = undefined
    }
    this.animateLook(now, delta)
    this.controls.update()
    if (!document.hidden) this.composer.render(delta)
  }
  private animateLook(now: number, delta: number) {
    const { mode, heat, marks, selected } = this.look, beat = still ? 0.8 : 0.5 + 0.5 * Math.sin(now * 5)
    for (const [id, body] of this.blocks) {
      body.flash = Math.max(0, body.flash - delta * 1.1)
      const mark = marks.get(id), level = heat.get(id) ?? 0, glow = body.material.emissive, [side] = body.mesh.material as THREE.MeshStandardMaterial[]
      if (mark) glow.copy(mark === 'error' ? red : amber).multiplyScalar(mark === 'error' ? 0.55 + beat * 1.1 : 0.2 + beat * 0.3)
      else if (mode === 'heat') glow.copy(heatColor(level)).multiplyScalar(Math.max(0, level - 0.35) * 0.9)
      else glow.copy(copper).multiplyScalar(body.flash * 0.75)
      if (selected === id) glow.add(new THREE.Color(0x16307a))
      else if (this.hovered === id) glow.add(new THREE.Color(0x0d2a22))
      side.emissive.copy(glow)
      const lift = (selected === id ? 0.45 : 0) + (mark === 'error' ? 0.18 + beat * 0.12 : 0)
      body.mesh.position.y += (body.center.y + lift - body.mesh.position.y) * Math.min(1, delta * 9)
      body.beacon.visible = mark === 'error' && this.lidOpen > 0.5
      ;(body.beacon.material as THREE.MeshBasicMaterial).opacity = 0.2 + beat * 0.3
    }
    for (const [id, body] of this.pins) {
      const mark = marks.get(id)
      body.material.emissive.copy(mark ? (mark === 'error' ? red : amber) : body.material.userData.high ? copper : dark).multiplyScalar(mark ? 0.5 + beat : 0.8)
      if (selected === id || this.hovered === id) body.material.emissive.add(new THREE.Color(0x1d3f90))
    }
    for (const body of this.links) {
      const t = body.start < 0 ? -1 : (now - body.start) / 0.75
      body.line.visible = this.lidOpen > 0.6 // nothing shines through the closed lid
      body.spark.visible = body.line.visible && t >= 0 && t <= 1
      if (body.spark.visible) body.curve.getPoint(t, body.spark.position)
      if (t > 1) body.start = -1
    }
  }
  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.composer.setPixelRatio(this.renderer.getPixelRatio())
    this.composer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.fov = w / h < 1.5 ? 34 + (1.5 - w / h) * 26 : 34 // narrow panes need a wider view to fit the chip
    this.camera.updateProjectionMatrix()
  }
  private clear(group: THREE.Object3D) {
    for (const child of [...group.children]) {
      group.remove(child)
      child.traverse(o => {
        if (!(o instanceof THREE.Mesh || o instanceof THREE.Sprite)) return
        if (o instanceof THREE.Mesh) o.geometry.dispose()
        for (const m of [o.material].flat() as (THREE.Material & { map?: THREE.Texture })[]) { m.map?.dispose(); m.dispose() }
      })
    }
  }
  dispose() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.controls.dispose()
    this.clear(this.scene)
    this.fadeMap?.dispose()
    this.scene.environment?.dispose()
    this.bloom.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }
}
