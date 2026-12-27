// Small source helpers shared by the standalone examples. The generated JAL
// has no runtime dependency on the catalogue or these JavaScript modules.
export const indent=src=>src.split("\n").map(line=>"    "+line).join("\n")
export const row=(i,n=2,b="bar")=>`UI.row(${b},${n},${i})?`
export const line=(i,n=3)=>`UI.column(box,${n},${i})?`
export const button=(label,id=10,area="bar",primary=true)=>`do UI.${primary?"primary":"button"}(${id},${area},"${label}")?;`
export const status=(value,b="box",id=60,ink="s.text")=>ink==="s.text"?`do UI.status(${id},${b},${value})?;`:`do UI.nodeIn(${id},0,A.status,A.centered,${b},16,${ink},${value},"")?;`
export const number=(v,b="box",id=60,ink="s.text")=>{
  const length=id===60?"count":"count"+id
  return `${length}=Convert.formatInto(edit digits,${v})?;
${status(`digits[0..${length}]`,b,id,ink)}`
}
export const action=(code,id=10)=>`when UI.clicked(e,${id}) {
${indent(code)}
}`
export const init=code=>`when e.state==0 {
${indent(code)}
}`
export const set=(data,values)=>values.map((n,i)=>`${data}[${i}] -> ${n};`).join("\n")
export const sample=(title,drawTip,eventTip,state,draw,event)=>({title,drawTip,eventTip,state,draw,event})
export const toggle=(state,id=10)=>action(`${state}[0] -> ${state}[0]^1;`,id)
// Standalone JAL examples embed the same sixteen-by-nine local landscape.
export const landscape=`sky={state[0]==0=>0xffc7e9ff;0xff263a59;};
peak={state[0]==0=>0xff589b88;0xff476d82;};
sun={state[0]==0=>0xffffbf4a;0xfffff3ca;};
each i<pixels.size {
    x=i%16;
    y=i/16;
    color={
        x>=11 and x<=12 and y>=1 and y<=2=>sun;
        x+y>=7 and x<=y+1=>peak;
        x+y>=13 and x<=y+5=>0xff26816d;
        sky;
    };
    pixels[i] -> color;
}
area=L.Box(box.x+(box.width-224)/2,box.y+(box.height-126)/2,224,126);`
export const change=(state,count,id=10)=>action(`${state}[0] -> (${state}[0]+1)%${count};`,id)
