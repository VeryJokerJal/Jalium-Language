export const load=async path=>{
  const res=await fetch(path)
  if(!res.ok)throw Error("无法读取 "+path)
  return res.arrayBuffer()
}
