// Optional UI preferences must never block startup on shared or locked-down PCs.
export function readPreference(key:string){
  try{return localStorage.getItem(key)}catch{return null}
}
export function writePreference(key:string,value:string){
  try{localStorage.setItem(key,value)}catch{/* React state still works for this session. */}
}
