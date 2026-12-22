const $ = selector => document.querySelector(selector)
const paths = {
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  heart:'M12 21 3 12C-2 5 7 0 12 6 17 0 26 5 21 12Z',
  arrow:'M3 12h18m-7-7 7 7-7 7', left:'M15 5l-7 7 7 7', right:'M9 5l7 7-7 7',
  shine:'M10 3Q10 12 2 13Q10 14 10 22Q11 14 18 13Q11 12 10 3ZM19 2v6M16 5h6',
  save:'M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6', code:'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  close:'M5 5l14 14M19 5 5 19', restore:'M4 4v6h6M4 10a8 8 0 1 1 1 7'
}
function icon(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="inherit" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>'
}
for (const i of document.querySelectorAll('i')) i.innerHTML = icon(i.dataset.icon)

const works = [
  ['knot','绯色纽结','几何','交错的环面曲线，织成一束流动的丝线。','绕行圈数',1,9,3],
  ['bloom','星籽花序','自然','微调种子的发散角，观察螺旋如何生长。','角度偏移',0,80,38],
  ['orbit','弦月轨道','几何','沿圆周连接倍数点，让直线包络出曲面。','倍数',2,31,5],
  ['dusk','落日切片','波场','层层圆弧沿波面展开，折出暮色的余温。','层间距',3,20,13],
  ['coral','珊瑚之森','自然','从一根枝条开始，递归生长十二层。','分叉角度',12,48,26],
  ['tide','引力潮汐','波场','三组波形相互叠加，勾勒出起伏的光之山脉。','空间频率',2,12,5]
].map(([id,title,category,description,param,min,max,value]) => {
  const bytes = Uint8Array.from(atob(programs[id].wasm), c => c.charCodeAt(0))
  return {id,title,category,description,param,min,max,value,module:new WebAssembly.Module(bytes)}
})

// The Jalium programs emit unsigned decimal samples, one per line.
function samples(work, value) {
  const result = []
  let n = 0, consumed = false
  const env = {
    read() {
      if (consumed) return 256
      consumed = true
      return value
    },
    write(byte) {
      if (byte === 10) { result.push(n); n = 0 }
      else n = n * 10 + byte - 48
    }
  }
  new WebAssembly.Instance(work.module,{env}).exports.main()
  return result
}

const {sin,cos,PI,sqrt} = Math
const tau = 2*PI
function draw(canvas, work, value, banner=false) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width, h = canvas.height
  const x0 = banner && w/h > 1.4 ? w*.69 : w*.5
  const y0 = banner && w/h < 1.4 ? h*.32 : h*.5
  const scale = Math.min(w/1.32,h)/600
  const data = samples(work,value)
  const colors = {
    tide:['#553699','#0c102a'], knot:['#732539','#1c0e20'], bloom:['#125553','#031b24'],
    orbit:['#26399c','#060d28'],dusk:['#ac4934','#331730'],coral:['#683773','#180e2a']
  }
  function paint(gradient,...stops) {
    stops.forEach((color,i)=>gradient.addColorStop(i/(stops.length-1),color))
    return gradient
  }
  function dot(x,y,r,color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x,y,r,0,tau)
    ctx.fill()
  }
  ctx.fillStyle = paint(ctx.createRadialGradient(x0,y0,0,x0,y0,h*.82), ...colors[work.id])
  ctx.fillRect(0,0,w,h)
  let seed = 7357
  const random = () => (seed = seed * 16807 % 2147483647)/2147483647
  for (let i=0;i<900*w/h;i++) {
    dot(random()*w, random()*h, (.25+random()**5*1.6)*scale,'#f0ddff77')
  }
  ctx.save()
  if (work.id==='tide') {
    const sky = Math.max(h*.17, y0-h*.2)
    const glow = ctx.createRadialGradient(x0,sky,0,x0,sky,h*.45)
    ctx.fillStyle = paint(glow,'#f7dbffbb','#aa77ff66','#826eff00')
    ctx.fillRect(0,0,w,h)
    dot(x0,sky,h*.13,paint(ctx.createLinearGradient(0,sky-h*.13,0,sky+h*.13),'#fffbff','#e8ceff','#be91fc'))
    const line = paint(ctx.createLinearGradient(0,0,w,0),'#8173fe','#7863f8','#e79cff','#918aff','#5bdeff')
    const mobile = banner && w<h*1.4
    for (let row=0;row<90;row++) {
      ctx.beginPath()
      for(let i=0;i<=480;i++) {
        const y = (data[row*481+i]-1280)/1280
        const u = i/480
        ctx.lineTo(w*u,h*((mobile ? .36 : .53)+row*.0059+y*.24+.058*sin(12*u+row*.034)))
      }
      ctx.strokeStyle = line
      ctx.lineWidth = scale*(row%5===0?2:1.15)
      ctx.globalAlpha = .9
      ctx.stroke()
      ctx.lineTo(w,h); ctx.lineTo(0,h)
      ctx.fillStyle = '#0c0c26'
      ctx.globalAlpha = .12
      ctx.fill()
    }
  } else {
    ctx.translate(x0,y0)
    ctx.scale(scale,scale)
    ctx.globalCompositeOperation = 'lighter'
    if (work.id==='knot') {
      ctx.scale(.89,.89)
      ctx.rotate(-.35)
      for(let j=0;j<100;j++) {
        const phase = j*tau/100
        ctx.beginPath()
        for(let i=0;i<data.length;i+=2) {
          const a = data[i]*tau/1200, b = data[i+1]*tau/1200
          const r = 197 + 90*cos(b) + 52*cos(phase+b)
          ctx.lineTo(r*cos(a)*1.2,r*sin(a)*.84+60*sin(b+phase))
        }
        ctx.strokeStyle = j%5 ? '#ff66392b' : '#ffbc7366'
        ctx.lineWidth = 1.3
        ctx.stroke()
      }
    } else if(work.id==='bloom') {
      data.forEach((angle,i)=>{
        const a = angle*PI/180000, r = sqrt(i)*7.6
        ctx.save()
        ctx.translate(r*cos(a),r*sin(a))
        ctx.rotate(a+.7)
        ctx.scale(1.7,.78)
        dot(0,0,2+r*.01, 'hsla('+(44+r*.42)+',85%,65%,'+(1-i/3400)+')')
        ctx.restore()
      })
    } else if(work.id==='orbit') {
      data.forEach((point,i)=>{
        const a=i*tau/data.length, b=point*tau/data.length
        ctx.beginPath()
        ctx.moveTo(282*cos(a),282*sin(a))
        ctx.lineTo(282*cos(b),282*sin(b))
        ctx.strokeStyle='hsla('+(205+50*sin(a))+',99%,64%,.23)'
        ctx.lineWidth=1.2
        ctx.stroke()
      })
    } else if(work.id==='dusk') {
      ctx.scale(.89,.89)
      data.forEach((square,i)=>{
        const r=sqrt(square)/3.5
        ctx.beginPath()
        ctx.ellipse(0,190-i*7,r,r*.39,.36*sin(i*.09),0,tau)
        ctx.strokeStyle='hsl('+(8+i*.62)+',100%,62%)'
        ctx.lineWidth=2.5
        ctx.stroke()
      })
    } else {
      let i=0
      function branch(x,y) {
        const depth=data[i++], a=data[i++]*PI/180
        const length=110*.81**(12-depth)
        const nx=x+length*cos(a), ny=y+length*sin(a)
        ctx.beginPath()
        ctx.moveTo(x,y);ctx.lineTo(nx,ny)
        ctx.lineWidth=depth*.55
        ctx.strokeStyle='#eda7fc90'
        ctx.stroke()
        if(depth===1) dot(nx,ny,2,'#ffab6caa')
        else {branch(nx,ny);branch(nx,ny)}
      }
      branch(0,280)
    }
  }
  ctx.restore()
}

const hero = $('.hero canvas'), modal = $('dialog'), preview = $('dialog canvas')
const slider = $('input[type=range]'), search = $('input[type=search]')
let featured = works.length-1, current, category='全部', savedOnly=false
let saved = new Set()
const key = 'jalium.gallery.saved'
try {saved = new Set(JSON.parse(localStorage.getItem(key)))} catch {}

const scenes = new Map()
function render(canvas,work,value=work.value) {
  scenes.set(canvas,[work,value])
  const ratio = Math.min(devicePixelRatio,2)
  canvas.width = Math.round(canvas.clientWidth*ratio)
  canvas.height = Math.round(canvas.clientHeight*ratio)
  if (canvas.width && canvas.height) draw(canvas,work,value,canvas===hero)
}
const resize = new ResizeObserver(entries=>{
  for(const {target} of entries) {
    const scene = scenes.get(target)
    if(scene && target.clientWidth) render(target,...scene)
  }
})
resize.observe(hero)
resize.observe(preview)
function feature(step) {
  featured = (featured+step+works.length)%works.length
  const work = works[featured]
  $('.hero h2').textContent = work.title
  $('.hero p').textContent = work.description
  $('#count').textContent = '0'+((featured+1)%works.length+1)+' / 0'+works.length
  render(hero,work)
}
$('#prev').onclick = ()=>feature(-1)
$('#next').onclick = ()=>feature(1)
$('#open').onclick = ()=>openWork(works[featured])
feature(0)

function showCode(visible) {
  $('#code').setAttribute('aria-expanded',visible)
  $('#source').hidden = !visible
  if(visible) $('#source').scrollIntoView({block:'nearest'})
}
function change() {
  $('output').value=slider.value
  render(preview,current,slider.valueAsNumber)
}
function openWork(work) {
  current=work
  $('#title').textContent=work.title
  preview.setAttribute('aria-label',work.description)
  $('#source').textContent=programs[work.id].source
  showCode(false)
  $('#param').textContent=work.param
  Object.assign(slider,{min:work.min,max:work.max,value:work.value})
  modal.showModal()
  modal.scrollTop=0
  change()
}
slider.oninput=change
$('#restore').onclick=()=>{slider.value=current.value;change()}
$('#close').onclick=()=>modal.close()
$('#code').onclick=()=>showCode($('#source').hidden)
$('#save').onclick=()=>{
  const image=document.createElement('canvas')
  image.width=2400
  image.height=Math.round(2400*preview.height/preview.width)
  draw(image,current,slider.valueAsNumber)
  const a=document.createElement('a')
  a.download=current.id+'-'+slider.value+'.png'
  a.href=image.toDataURL()
  a.click()
}

const cards=works.map(work=>{
  const card=document.createElement('article')
  card.innerHTML='<button class="work"><canvas aria-hidden="true"></canvas><span class="caption">'+work.title+'<small>'+work.category+'</small></span></button><button class="like"><i>'+icon('heart')+'</i></button>'
  const like=card.querySelector('.like')
  like.setAttribute('aria-label','收藏'+work.title)
  like.onclick=()=>{
    if(saved.has(work.id)) saved.delete(work.id)
    else saved.add(work.id)
    filter()
    if(card.hidden) ($('#grid article:not([hidden]) .like') || $('#reset')).focus()
    try {localStorage.setItem(key,JSON.stringify([...saved]))}
    catch {$('#status').textContent='收藏仅在本次打开期间有效'}
  }
  card.querySelector('.work').onclick=()=>openWork(work)
  $('#grid').append(card)
  const canvas=card.querySelector('canvas')
  scenes.set(canvas,[work,work.value])
  resize.observe(canvas)
  return {work,card,like}
})
for(const name of ['全部','几何','自然','波场']) {
  const button=document.createElement('button')
  button.textContent=name
  button.onclick=()=>{category=name;filter()}
  $('#filters').append(button)
}
function filter() {
  const q=search.value.trim().toLowerCase()
  let count=0
  for(const {work,card,like} of cards) {
    like.setAttribute('aria-pressed',saved.has(work.id))
    card.hidden=(savedOnly && !saved.has(work.id)) ||
      (category!=='全部' && work.category!==category) ||
      ![work.id,work.title,work.category].some(s=>s.includes(q))
    if(!card.hidden) count++
  }
  for(const button of $('#filters').children) button.setAttribute('aria-pressed',button.textContent===category)
  $('#favorites').setAttribute('aria-pressed',savedOnly)
  $('.hero').hidden=Boolean(q || savedOnly)
  $('#collection h2').textContent=savedOnly?'我的收藏':q?'搜索结果':'作品集'
  $('#empty').hidden=count>0
  $('#status').textContent='共 '+count+' 幅作品'
}
search.oninput=filter
$('#favorites').onclick=()=>{savedOnly=!savedOnly;filter()}
$('#reset').onclick=()=>{
  savedOnly=false
  category='全部'
  search.value=''
  filter()
  $('#filters button').focus()
}
filter()
