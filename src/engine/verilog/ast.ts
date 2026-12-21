import type { SourceSpan } from '../../types/netlist'
import type { NumberLiteral } from './lexer'

interface Spanned { span: SourceSpan }
export type Expr = Spanned & (
  | { kind: 'num'; num: NumberLiteral }
  | { kind: 'id'; name: string }
  | { kind: 'index'; base: Expr; index: Expr }
  | { kind: 'range'; base: Expr; msb: Expr; lsb: Expr }
  | { kind: 'part'; base: Expr; start: Expr; width: Expr; down: boolean }
  | { kind: 'unary'; op: string; arg: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'ternary'; cond: Expr; yes: Expr; no: Expr }
  | { kind: 'concat'; parts: Expr[] }
  | { kind: 'repeat'; count: Expr; parts: Expr[] }
  | { kind: 'call'; name: string; args: Expr[] }
)
export interface CaseArm extends Spanned { labels: Expr[]; body: Stmt }
export type Stmt = Spanned & (
  | { kind: 'block'; body: Stmt[] }
  | { kind: 'assign'; target: Expr; value: Expr; blocking: boolean }
  | { kind: 'if'; cond: Expr; yes: Stmt; no?: Stmt }
  | { kind: 'case'; casez: boolean; subject: Expr; arms: CaseArm[]; fallback?: Stmt }
  | { kind: 'for'; variable: string; init: Stmt; cond: Expr; step: Stmt; body: Stmt }
  | { kind: 'readmem'; file: string; hex: boolean; memory: string }
  | { kind: 'empty' }
)
export interface Range { msb: Expr; lsb: Expr }
export interface Declaration extends Spanned {
  name: string; net: 'wire' | 'reg' | 'logic' | 'integer'; direction?: 'input' | 'output'
  signed: boolean; range?: Range; array?: Range; init?: Expr
}
export interface Parameter extends Spanned { name: string; local: boolean; range?: Range; value: Expr }
export interface Connection extends Spanned { name?: string; value?: Expr }
export interface SensitivityItem extends Spanned { edge?: 'posedge' | 'negedge'; name: string }
export interface Always extends Spanned { sensitivity: SensitivityItem[] | '*'; body: Stmt }
export interface Instance extends Spanned { module: string; name: string; params: Connection[]; ports: Connection[] }
/** What can stand in a module or inside a generate block. */
export interface Body {
  params: Parameter[]; declarations: Declaration[]
  assigns: (Spanned & { target: Expr; value: Expr })[]; always: Always[]; initial: (Spanned & { body: Stmt })[]
  instances: Instance[]; generates: Generate[]; errors: SourceSpan[]
}
/** A named group of items, copied (for) or chosen (if, case) while the design is built. */
export interface GenerateBlock { label?: string; body: Body }
export type Generate = Spanned & (
  | { kind: 'for'; variable: string; init: Expr; cond: Expr; step: Expr; block: GenerateBlock }
  | { kind: 'if'; cond: Expr; yes: GenerateBlock; no?: GenerateBlock }
  | { kind: 'case'; subject: Expr; arms: { labels: Expr[]; block: GenerateBlock }[]; fallback?: GenerateBlock }
)
export interface FunctionAst extends Spanned { name: string; signed: boolean; integer: boolean; range?: Range; inputs: Declaration[]; locals: Declaration[]; body: Stmt }
export interface ModuleAst extends Spanned, Body { name: string; nameSpan: SourceSpan; ports: string[]; functions: FunctionAst[] }
