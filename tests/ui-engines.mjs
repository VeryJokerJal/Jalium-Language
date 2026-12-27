// Use the local Playwright build by default. CI or an offline installation
// can point to individual browser executables without changing other engines.
const pw=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
export function launch(engine){
  if(!["chromium","edge","firefox","webkit"].includes(engine))throw Error("Unknown engine "+engine)
  const executablePath=engine==="edge"?process.env.JALIUM_BROWSER:process.env["JALIUM_"+engine.toUpperCase()]
  if(engine==="edge"&&!executablePath)return pw.chromium.launch({channel:"msedge"})
  return pw[engine==="edge"?"chromium":engine].launch({executablePath})
}
