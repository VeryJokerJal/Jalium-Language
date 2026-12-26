// Execute the same symbolic source through the production compiler on
// all seven architectures. Native images run in the ISA harness.
import {strict as assert} from "node:assert"
import {readFileSync,existsSync} from "node:fs"
import {openSession,openWorkerSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"
import {packStandard,unpack} from "../tools/standard-package.mjs"
import {machine} from "./isa/host.mjs"

const pkg = readFileSync(new URL("../stdlib/Std.jalpkg",import.meta.url))
// Extreme exponents are checked as high words to include the signs
// without charging decimal expansion to the ISA instruction budget.
const words = (...values)=>values.map(x=>{
  const data = new DataView(new ArrayBuffer(8))
  data.setFloat64(0,x)
  return data.getUint32(0)
}).join("\n")
const re = Math.sqrt(0.25*1.7e308+0.5*1.6e308), im = Math.sqrt(0.5*1.6e308-0.25*1.7e308)
// 8^12 tuples cannot be indexed by one u32. Stop in the first
// iteration. A materializing solver could not construct this domain.
const independent=Array.from({length:12},(_,j)=>
  Array.from({length:8},(_,i)=>"(?v"+j+"-"+(i+1)+")").join("")+"=0;").join("")
const progressions=[
  // Equal exponent gaps. Keep the root at zero only once and give
  // an odd power one branch for each distinct real level.
  ["b=5.0;c=4.0;each ?x^4-b?x^2+c=0{print x;}",["-2","-1","1","2"]],
  ["b=9.0;each 8-b?x^3+?x^6=0 {print x;}",["1","2"]],
  ["b=5.0;each ?x^7- b?x^5+4?x^3=0{print x;}",["-2","-1","0","1","2"]],
  ["c=8.0;each ?x^4096=c?x^4093{print x;}",["2","0"]],
  ["c=1.0;each ?x^5+2?x^3+c?x=0{print x;}print 9;","0\n9"],
  ["b=2.0;each ?x^6+b?x^3+1=0{print x;}","-1"],
  ["a=0.0;each a?x^8+?x^4=16 {print x;}",["-2","2"]],
  ["b=5.0;c=4.0;each ?x^4096-b?x^2048+c=0{print bits(x,1);}",words(4**(1/2048),-(4**(1/2048)),1,-1).split("\n")],
  ["b=5.0;c=4.0;each ?x^4094-b?x^2047+c=0{print bits(x,1);}",words(4**(1/2047),1).split("\n")],
  ["b=5.0;c=4.0;each ?x^4-b?x^2+c=0{each ?y^4-5?y^2+c=0{print x*10.0+y;}}",
    [2,-2,1,-1].flatMap(x=>[2,-2,1,-1].map(y=>String(x*10+y)))],
  ["b=1.0;each complex ?z^6+b?z^3+1=0 {print bits(z.re,1);}",
    [1,4,7].flatMap(k=>Array(2).fill(words(Math.cos(k*2*Math.PI/9))))],
  ["b=2.0;n:=0;each complex ?z^16-b?z^8+1=0{n->n+1;}print n;","8"],
  ["print sparse(5.0,4.0) catch e=>e;print sparse(2.0,1.0) catch e=>e;","80\n80"],
  ["print sparse(-5.0,4.0) catch e=>e;print sparse(0.0/0.0,1.0) catch e=>e;","81\n65"],
  ["b=2.0;?x^6-b?x^3+1=0; print x;","1"],
  ["b=1.0;?x^7+b?x^5+?x^3=0;print x;","0"],
]
const cases=[
  // Couple two powers through their sum and difference, a known
  // coordinate, or a pair of independent right hand sides.
  ["a=5.0;b=3.0;each {?x^2+?y^2=a;?x^2-?y^2=b;} {print 10.0*x+y;}",["21","19","-19","-21"]],
  ["a=24.0;b=-8.0;each {?y^4-?x^3=-b;a=?x^3+?y^4;} {print 10.0*x+y;}",["22","18"]],
  ["a=4.0;b=2.0;each {-?x^2=-a;-?y=-b;} {print 10.0*x+y;}",["22","-18"]],
  ["a=1.0;each {?x^4095=-a;?y^4096=a;} {print 10.0*x+y;}",["-11","-9"]],
  ["a=8.0;b=24.0;each {?x^3=a;?x^3+?y^4=b;} {print 10.0*x+y;}",["22","18"]],
  ["a=8.0;b=24.0;each {?y^4+?x^3=b;?x^3=a;} {print 10.0*x+y;}",["22","18"]],
  ["a=8.0;b=-8.0;each {?x^3=a;?x^3-?y^4=b;} {print 10.0*x+y;}",["22","18"]],
  ["a=8.0;b=-8.0;each {?y^4-?x^3=-b;?x^3=a;} {print 10.0*x+y;}",["22","18"]],
  ["a=-8.0;b=32.0;solve {?x^3=a;?y^5=b;} print x;print y;","-2\n2"],
  ["a=16.0;b=16.0;solve {?x^4+?y^3=a;?y^3-?x^4=b;} print x;print y;","0\n2.51984209978975"],
  ["a=0.0;solve {?x^2=a;?y^4096=-a;} print x;print y;","0\n0"],
  ["a=4.0;b=-1.0;each {?x^2=a;?y^2=b;} {print x;} print 4;","4"],
  ["a=4.0;b=-1.0;solve {?x^2=a;?y^2=b;} print x;",/no isolated solution/,80],
  ["a=4.0;b=3.0;solve {?x^2=a;?y^2=b;} print x;",/unique answer/,81],
  ["a=0.0/0.0;each {?x^2=a;?y^3=1;} {print y;}",/invalid equation/,65],
  ["a=1e308;each {?x^5=a;?x^5+?y^4=-a;} {print y;}",/limit exceeded or result out of range/,75],
  ["a=f64.fromBits(1);each {?x^2+?y^3=a;?x^2-?y^3=0;} {print x;}",/limit exceeded or result out of range/,75],
  ["a=f64.fromBits(1);each {?x^2+?y^3=a;?x^2-?y^3=a;} {print bits(x,1);}",words(-Math.sqrt(Number.MIN_VALUE),Math.sqrt(Number.MIN_VALUE))],
  ["a=4.0;each {?x^2=a;?y^2=a;} {print 1; x*x==y*y=>42;}","1",42],
  ["a=4.0;each {?x^2=a;?y^2=1;} {each {?z^2=a;?w^2=0;} {print x+y+z+w;}}",["-5","-3","-1","-1","1","1","3","5"]],
  ["a=4.0;each {?x^2=a;?y^2=1;} {print x+y;} ?x+4=2;print x;",["-3","-1","1","3","-2"]],
  // Dynamic binomials keep their coefficients at run time.
  ["b=16.0;each ?x^4=b {print x;}","2\n-2"],
  ["b=16.0;each -?x^4=-b {print x;}","2\n-2"],
  ["b=8.0;?x^3=-b;print x;","-2"],
  ["a=2.0;b=64.0;?x^5*a=b;print x;","2"],
  ["a=2.0;b=128.0;each a?x^6=b {print x;}","2\n-2"],
  ["v=-1.0;each ?x^4095=v {print x;}","-1"],
  ["v=1.0;each ?x^4096=v {print x;}","1\n-1"],
  ["v=-1.0;each ?x^4096=v {print x;}print 42;","42"],
  ["v=0.0;each ?x^4096=v {print x;}","0"],
  ["v=0.0;?x^4096=v;print x;","0"],
  ["a=0.0;each a?x^7=1 {print x;}print 42;","42"],
  ["a=0.0;each a?x^7=0 {print x;}",/unique answer/,81],
  ["a=0.0;a?x^7=1;print x;",/no isolated/,80],
  ["v=-1.0;?x^4096=v;print x;",/no isolated/,80],
  ["v=1.0;?x^4096=v;print x;",/unique answer/,81],
  ["v=f64.fromBits(0x7ff0000000000000);each ?x^4096=v {print x;}",/invalid equation/,65],
  ["v=f64.fromBits(0x7ff8000000000000);each ?x^15=v {print x;}",/invalid equation/,65],
  ["v=1.0;each ?x^16=v{each ?y^9=x {print x+y;}print x;}","2\n1\n-2\n-1"],
  ["v=1.0;each complex ?x^4=v {print x;}",["1","-1","i","-i"]],
  ["v=1.0;each ?x^3-v*?x=0 {print x;}",["0","1","-1"]],
  ["a=1e-308;b=1e308;a?x^3=b;print x;","2.15443469003188e205"],
  // Constant higher powers, exact splitting and repeated roots.
  ["?x^3=2;print bits(x,1);",words(1.2599210498948732)],
  ["each ?x^3-6?x^2+11?x-6=0{print x;}","1\n2\n3"],
  ["each ?x^6-6?x^4+12?x^2-8=0{print bits(x,1);}",words(-Math.SQRT2,Math.SQRT2)],
  ["27?x^3-27?x^2+9?x-1=0;print bits(x,1);",words(1/3)],
  ["each ?x^3-3?x+2=0 {print x;}","-2\n1"],
  ["each ?x^8=1{print x;}","1\n-1"],
  ["each ?x^8+1=0{print x;}print 99;","99"],
  ["?x^4+1=0;print x;",/no isolated/,80],
  ["?x^4-5?x^2+4=0;print x;",/unique answer/,81],
  ["each ?x^3-18014398509481985?x^2+81129638414606690702988259885056?x=0{print x;}",/out of range/,75],
  ["?x^3-18014398509481985?x^2+81129638414606690702988259885056?x=0;print x;",/unique answer/,81],
  ["each {?y=?x-9007199254740992;?x^3-18014398509481985?x^2+81129638414606690702988259885056?x=0;}{print bits(y,1);}",words(-9007199254740992,0,1).split("\n")],
  ["each { ?x^3-6?x^2+11?x-6=0; ?y+2?x=4; } {print x;print y;}","3\n-2\n2\n0\n1\n2"],
  ["each {?x?y^2-3?y=2;?x=?y;} {print x;print y;}","-1\n-1\n2\n2"],
  ["solve {27?x^3-27?x^2+9?x-1=0;?y=3?x-1;} print bits(x,1);print y;",words(1/3)+"\n0"],
  ["each {?x^3=?y^3;?x=?y;} {print x;}",/unique answer/,81],
  ["each {?x^3=?y^3+1;?x=?y;} {print x;}print 99;","99"],
  ["each ?x^3-?x=0 { each ?y^4-4?y^2=0{print x+y;}print x;}","-3\n-1\n1\n-1\n-2\n0\n2\n0\n-1\n1\n3\n1"],
  ["each complex ?x^3+?x=0 {print x;}","0\ni\n-i"],
  ["each complex ?x^4+2?x^2+1=0 {print x;}","i\n-i"],
  ["each complex {3?x^3-?x^2+3?x-1=0;?y=1-3?x;} {print x;print y;}","0.333333333333333\n0\n-i\n1 + 3i\ni\n1 - 3i"],
  ["each complex ?x^3=1 {print x.re;print bits(x.im,1);}","1\n0\n-0.5\n"+words(Math.sqrt(0.75))+"\n-0.5\n"+words(-Math.sqrt(0.75))],
  ["each {"+independent+"} {print 1;v0>0.0 and v11>0.0=>42;}","1",42],
  ["each {?v0^2=0;?v1^2=0;?v2^2=0;?v3^2=0;?v4^2=0;?v5^2=0;?v6^2=4;} {print v6;}",["2","-2"]],
  ["each {?v0^2=0;?v1^2=0;?v2^2=0;?v3^2=0;?v4^2=0;?v5^2=0;?v6^2=-1;} {print v6;}print 33;","33"],
  // Eliminate in a monic polynomial per variable. Sorting the
  // encoded tuples checks the combinations independently of visit order.
  ["each {?x^2+?y^2=5;?x^2-?y^2=3;} {print 10.0*x+y;}",["21","19","-19","-21"]],
  ["each {?x^3+?y^2=9;?x^3-?y^2=7;} {print 10.0*x+y;}",["21","19"]],
  ["each {2?x^3-2?x+3?y^2=12;6?y^2-?x^3+?x=24;} {print 10.0*x+y;}",["-12","-8","-2","2","8","12"]],
  ["each complex {?x^2+?y^2=-5;?x^2-?y^2=3;} {print 10.0*x.im+y.im;}",["-12","-8","8","12"]],
  ["solve {(?x-2)^2+(?y-3)^2=0;(?x-2)^2-(?y-3)^2=0;}print x;print y;","2\n3"],
  ["solve {?x^3+?y^3=35;?y^3-?x^3=19;}print x;print y;","2\n3"],
  ["solve {?x^2+?y^2=5;?x^2-?y^2=3;}print x;",/unique answer/,81],
  ["solve {?x^2+?y^2=-5;?x^2-?y^2=3;}print y;",/no isolated/,80],
  ["each {?x^2+?y^2=-5;?x^2-?y^2=3;} {print x;}print 8;","8"],
  ["each {(?x-9007199254740992)(?x-9007199254740993)=0;?y^2=9;} {print x;}",/out of range/,75],
  ["each {?x^2=4;?y^2=1;} {each {?a^2=1;?b^2=0;} {print 100.0*x+10.0*y+a+b;}}",["-211","-209","-191","-189","189","191","209","211"]],
  // The two signs of x+y and x-y. Keep each solution tuple together.
  ["each {?x^2 + ?y^2 = 20000000000000002; ?x?y = 9999999999999999;} {print x;print y;}","100000001\n99999999\n99999999\n100000001\n-100000001\n-99999999\n-99999999\n-100000001"],
  ["each {?x^2 + ?y^2 = 20000000000000000000000000000000001; ?x?y = 10000000000000000000000000000000000;} {print x;print y;}",/out of range/,75],
  ["each {(?x+?y)^2=9;(?x-?y)^2=1;}{print x;print y;}","2\n1\n1\n2\n-2\n-1\n-1\n-2"],
  ["each {?x?y=2;5=?y^2+?x^2;} {print x;print y;}","2\n1\n1\n2\n-2\n-1\n-1\n-2"],
  ["each {?x^2 + ?y^2=2; ?x?y=0;} {print x;print y;}","1.4142135623731\n0\n0\n1.4142135623731\n-1.4142135623731\n0\n0\n-1.4142135623731"],
  ["solve {?x^2 + ?y^2=0; ?x?y=0;} print x;print y;","0\n0"],
  ["solve {?x^2 + ?y^2=5; ?x?y=2;} print x;print y;",/unique answer/,81],
  ["solve {?x^2 + ?y^2=5; ?x?y=3;} print x;print y;",/no isolated/,80],
  ["each {?x^2+?y^2=5;?x?y=2;}{print x;each {?u^2+?v^2=2;?u?v=1;}{print x+u;}print y;}","2\n3\n1\n1\n1\n2\n0\n2\n-2\n-1\n-3\n-1\n-1\n0\n-2\n-2"],
  ["each complex {?x^2+?y^2=6;?x?y=-5;} {print x;print y;}","2 + i\n-2 + i\n-2 + i\n2 + i\n-2 - i\n2 - i\n2 - i\n-2 - i"],
  ["a=-5.0;b=-6.0;each complex {?x?y=a;?x^2+?y^2=b;} {print x;print y;}","1 + 2i\n-1 + 2i\n-1 + 2i\n1 + 2i\n-1 - 2i\n1 - 2i\n1 - 2i\n-1 - 2i"],
  ["a=1e308;b=1e-310;each {?x^2+?y^2=a;?x?y=b;} {print x;print y;}",/out of range/,75],
  ["a=0.0/0.0;b=1.0;each {?x^2+?y^2=a;?x?y=b;} {print x;print y;}",/nonfinite/,65],
  ["a=0.0;b=0.0;solve {?x^2+?y^2=a;?x?y=b;}print x;print y;","0\n0"],
  ["a=3.0;b=2.0;solve {?x^2+?y^2=a;?x?y=b;}print x;print y;",/no isolated/,80],
  ["a=3.0;b=2.0;solve complex {?x^2+?y^2=a;?x?y=b;}print x;print y;",/unique answer/,81],
  ["c=6.0;v=5.0;each {c=?x^2+?y^2;-?x?y=v;}{print x;}print 5;","5"],
  ["v=2.0;each {5=?x^2+?y^2;0-?x?y=v;}{print x;print y;}","2\n-1\n-1\n2\n-2\n1\n1\n-2"],
  ["v=2.0;each {?x^2+?y^2=5;?x?y=v;}{each {?u^2+?w^2=5;?u?w=v;}{print x*u+y*w;}}","5\n4\n-5\n-4\n4\n5\n-4\n-5\n-5\n-4\n5\n4\n-4\n-5\n4\n5"],
  ["s=1e300;p=1e-52;each {?x^2+?y^2=s;?x?y=p;}{print bits(x,1);print bits(y,1);}",words(1e150,1e-202,1e-202,1e150,-1e150,-1e-202,-1e-202,-1e150)],
  ["a=1.7e308;b=1.6e308;each complex {?x^2+?y^2=a;?x?y=b;} {print bits(x.re,1);print bits(x.im,1);}",words(re,im,re,-im,-re,-im,-re,im)],
  ["each {?x^2+?y^2=20000000000000001;?x?y=10000000000000001;} {print x;}print 42;","42"],
  // Affine sections of a quadratic. Compare complete tuples, including
  // translations where one component alone cannot distinguish the roots.
  ["each {?x^2 - 200000000?x + 9999999999999999=0;?x+?y=100000000;} {print x;print y;}","100000001\n-1\n99999999\n1"],
  ["each {?x^2=4;?y=1;} {print x;print y;}","-2\n1\n2\n1"],
  ["each {?z^2=4;?x=1;?y=2;} {print x;print y;print z;}","1\n2\n-2\n1\n2\n2"],
  ["each {?x^2=4;?x+?y=5;?z=?y-5;} {print x;print y;print z;}","2\n3\n-2\n-2\n7\n2"],
  ["each {?x^2=4;?x+?y=5;?z=7;} {print x;print y;print z;}","2\n3\n7\n-2\n7\n7"],
  ["each complex {?x^2+1=0;?x+?y=5;?z=7;} {print x;print y;print z;}","-i\n5 + i\n7\ni\n5 - i\n7"],
  ["each {?x^2+1=0;?x+?y=5;?z=7;} {print x;print y;print z;} print 9;","9"],
  ["solve {?x^2+1=0;?x+?y=5;?z=7;} print x;",/no isolated/,80],
  ["solve {?x^2-?y^2+?x=3;?x=?y;} print x;print y;","3\n3"],
  ["each {?x^2-?y^2=0;?x=?y;}{print y;}",/unique answer/,81],
  ["each {?x^2+?y^2=25;3?x+4?y=25;}{print x;print y;}","3\n4"],
  ["each complex {?x^2+?y^2=25;3?x+4?y=25;}{print x; print y; each complex {?w^2=1;?s=3;}{print w;print s;}}","3\n4\n-1\n3\n1\n3"],
  ["each (?x-1)(?x-2)(?x-3)=0 {each {?z^2=4;?zz=13;}{print x; print z;print zz;}}","1\n-2\n13\n1\n2\n13\n2\n-2\n13\n2\n2\n13\n3\n-2\n13\n3\n2\n13"],
  ["each {(2?x-18014398509481985)^2=1;?y=0;}{print x;}",/out of range/,75],
  ["each {(2?x-18014398509481985)^2=1;?x-?y=9007199254740992;}{print y;}","0\n1"],
  ["each {?x^2+?y^2=5;?x-?y=1;}{print x;print y;}","-1\n-2\n2\n1"],
  ["solve {?x^2+?y^2=5;?x-?y=1;}print x;",/unique answer/,81],
  ["each complex {?x^2=1;?y=?x/2;?z=3?y+7;} {print x;print y;print z;}","-1\n-0.5\n5.5\n1\n0.5\n8.5"],
  ["each {?x^2-?y^2=4;?x=?y;} {print x;}print 42;","42"],
  ["each {2?x-3?y=4;?x=2;?z^2+?z=-1;} {print x;}print 42;","42"],
  ["each { ?x+?y=3; ?x^2+?x?y=6; ?z=?x+?y; }{print x;print y;print z;}","2\n1\n3"],
  ["each {?t^2=4;?x=?t;?y=?x+?t;?z=?x+?y;}{each {?a^2-?b=0;?b=4;}{print a*z;}}","12\n-12\n-12\n12"],
  // Expanding these products first would lose distinct roots or
  // overflow the coefficients long before the degree limit.
  ["each (?x-100000000)(?x-100000001)(?x-99999999)=0{print x;}",["100000000","100000001","99999999"]],
  ["each (2?x-1)(?x-3)(-2-4?x)=0{print x;}",["0.5","3","-0.5"]],
  ["each (3?x-1)(-9?x+3)(?x-1/3)=0 {print x;}","0.333333333333333"],
  ["each (?x-1)^4094(?x-2)(?x-3)=0{print x;}",["1","2","3"]],
  ["each complex 0=(?x-1)(?x-2)(?x+4){print x;print x.im;}",["1","0","2","0","-4","0"]],
  ["each "+Array.from({length:32},(_,i)=>"(?x-"+(i+1)+")").join("")+"=0{print x;}",Array.from({length:32},(_,i)=>String(i+1))],
  ["each (?x-1)(?x-2)(?x-3)(?x+4)=0{each (?y-1)(?y-2)(?y-3)=0{print x*y;}}",
      ["1","2","3","2","4","6","3","6","9","-4","-8","-12"]],
  ["a=f64.cast(read); each (?x-a)(?x+1)(?x-a)=0{print x;}",["256","-1"]],
  ["a=0.0/0.0; each (?x-a)(?x-1)(?x-2)=0{print x;}",/nonfinite/,65],
  ["each (?x-9007199254740992)(?x-9007199254740993)(?x-1)=0{print x;}",/out of range/,75],
  ["(2?x-2)(?x-1)(3-3?x)=0;print x;","1"],
  ["(?x-2)(?x-3)(?x-4)=0;print x;",/unique answer/,81],
  ["(?x-9007199254740992)(?x-9007199254740993)(?x-9007199254740992)=0;print x;",/unique answer/,81],
  ["each (?x-1)(?x-2)(?x-3)*0=0{print x;}",/unique answer/,81],
  ["each (?x-1)(?x-2)(?x^2-16)=0{print x;}",["-4","4","2","1"]],
  ["each (?x-1)(?x-2)(?x-3)-6=0{print x;}","4"],
  ["each (?x-1)(?x-2)(?x-3)=6{print x;}","4"],
  ["each (?x-2)// )+ 12\n(?x+1)(?x-2)=0 {print x;}",["2","-1"]],
  // Rounding the constant first would change the root count.
  ["each ?x^2-200000000?x+9999999999999999=0{print x;}", "100000001\n99999999"],
  ["each ?x^2-200000000?x+10000000000000001=0{print x;}print 42;", "42"],
  ["each complex ?x^2-200000000?x+10000000000000001=0{print x.re;print x.im;}", "100000000\n1\n100000000\n-1"],
  ["?x^2-200000000?x+10000000000000000=0;print x;", "100000000"],
  ["each (?x-1)^2=2{print x;}", "2.41421356237309\n-0.414213562373095"],
  ["each complex ?x^2=2{each complex ?y^2+2=0{print x.re;print y.re;}}", "-1.4142135623731\n0\n-1.4142135623731\n0\n1.4142135623731\n0\n1.4142135623731\n0"],
  ["each complex ?x^2-4?x+4=0{print x;}", "2"],
  ["each (?x-1000000000000000000)^2=2{print x;}",/limit exceeded or result out of range/,75],
  ["each {?x+?y=200000000;?x?y=9999999999999999;}{print x;print y;}", "100000001\n99999999\n99999999\n100000001"],
  ["each {?x+?y=6;?x?y=9;}{print x;print y;}", "3\n3"],
  ["each ?x^2+?x/3=0{print x;}", "-0.333333333333333\n0"],
  ["each ?x^2-1/3=0{print x;}", "-0.577350269189626\n0.577350269189626"],
  ["do monic(-5.0,4.0)?;do monic(5.0,4.0)?;", "4\n1\n-4\n-1"],
  ["do monic(0.0,-9.0)?; do monic(-6.0,9.0)?;", ["-3","3","3"]],
  ["do monic(-1e100,1.0)?;", "1e100\n1e-100"],
  ["print monic(1.0,1.0/0.0) catch e=>e;", "65"],
  ["do mixed(5.0,3.0)?;do mixed(1.0e308,1.0e308)?;", "4\n1\n1e308\n0"],
  ["print mixed(0.0/0.0,4.0) catch e=>e;", "65"],
  ["do symmetric(5.0,4.0)?;do symmetric(-5.0,4.0)?;", "4\n1\n1\n4\n-4\n-1\n-1\n-4"],
  ["do symmetric(4.0,4.0)?;do symmetric(1.0,2.0)?;", "2\n2"],
  ["a=f64.cast(read);each ?x^2-a*?x=0 {print x;}",["0","256"]],
  ["a=f64.cast(read); each ?x^2-a*?x+255=0 {print x;}",["1","255"]],
  ["read+1=?x;print x;","257"],
  ["f64.cast(4)=?x; print x;","4"],
  ["complex=3; complex*?x=6; print x;","2"],
  ["n=4; each complex n*?x^2=-4 {print x;}",["i","-i"]],
  ["?x+?y=6; 2?x-?y=3; print x;print y;","3\n3"],
  ["?x+ // ; }\n ?y=4; ?x-?y=2;print x;print y;","3\n1"],
  ["?x=99999999999999999999999999999999999999/7*7-99999999999999999999999999999999999998;print x;","1"],
  ["?x=3/340282366920938463463374607431768211451*340282366920938463463374607431768211451/3;print x;","1"],
  ["each {?x+?y=5;?x?y=6;} {print x;print y;}","3\n2\n2\n3"],
  ["solve {?x+?y=2;?x?y=1;} print x; print y;","1\n1"],
  ["each {6=?a?b; 5=?b+?a;} {each ?x^2=4{print x*a;} print b;}","-6\n6\n2\n-4\n4\n3"],
  ["solve {2=?b-?a; 12=?a+?b;} print a;print b;", "5\n7"],
  ["solve {?x+?y=1e308;?x-?y=1e308;} print x; print y;", "1e308\n0"],
  ["solve {?x+?y=1; ?y?x=1;} print x;",/no isolated solution/,80],
  ["?x = 0.0e-500; print x; print line(1.0/0.0) catch e=>f64.cast(e);","0\n65"],
  ["print divisor(0.0) catch e=>f64.cast(e);print divisor(1.0/0.0) catch e=>f64.cast(e);print divisor(2.0)?;","65\n65\n1"],
  ["?x+4=2;print x/0.0; print 0.0/0.0;", "-inf\nnan"],
  ["?x+9007199254740993=9007199254740992; print x;","-1"],
  ["?x=0.3-0.2-0.1; print x; 0.1?y + 0.2?y = 3; print y;", "0\n10"],
  ["?x/3+?x/7-10?x/21+?x=9; print x;", "9"],
  ["?x=99999999999999999999999999999999999999-99999999999999999999999999999999999998; print x;", "1"],
  ["?x=0.200_000_000_000_000_000_1-0.2; print x;","1e-19"],
  ["?x=0xffffffffffffffff-18446744073709551614; print x;","1"],
  ["each (?x-0.1)^3*(?x-10)^2=0.0{print x;}","10\n0.1"],
  ["each 0=(?x-1)^2700(?x+2)^1396{print x;}","-2\n1"],
  ["each ?x^2*(?x-1)^2-4=0 {print x*x*(x-1.0)*(x-1.0);}","4\n4"],
  ["each 1-?x^2=0{print x;}",["1","-1"]],
  ["each 0=1-?x^2{print x;}",["1","-1"]],
  ["?x=49367519740557842568108670218610401378.e-38;print x;","0.493675197405578"],
  ["solve { ?x+?y=3; 2?x+2?y=6; } print x;",/unique answer/,81],
  ["solve { ?x+?y=3; 2?x+2?y=7; } print x;",/no isolated solution/,80],
  ["each { ?x+?y=3; 2?x+2?y=7; } { print x; } print 42;","42"],
  ["each { ?x+?y=3; 2?x+2?y=6; } { print y; }",/unique answer/,81],
  ["each complex { ?x+?y=2; ?x-?y=4; } { print x.re; print y; each ?s=1{print s;} }","3\n-1\n1"],
  ["solve {?x+?y=9007199254740993; ?x-?y=9007199254740991;} print x; print y;","9.00719925474099e15\n1"],
  ["solve { ?y+?z=5; ?z+?x=4; ?x+?y=3; } print x;print y;print z;", "1\n2\n3"],
  ["solve { 0?x+?y=3;?x=2; } print x;print y;","2\n3"],
  ["each ?x=9{each ?y^2=4 {print x+y;}}","7\n11"],
  ["do triangle(1.0,2.0,3.0)?;", "1\n0\n2"],
  ["do triangle(0.0,2.0,2.0)?;", "0\n0\n2"],
  ["print tiny(1e-280)?;", "42"],
  ["print triangle(1.0/0.0,2.0,2.0) catch e=>e;", "65"],
  ["do weights(2.0,10.0)?;", "6\n2"],
  ["do squares(-4.0)?;do squares(0.0)?;do squares(-0.0)?;do squares(9.0)?;","0\n0\n-3\n3"],
  ["print squares(1.0/0.0) catch e=>e; print squares(0.0/0.0) catch e=>e;", "65\n65"],
  ["print single(-4.0) catch e=>f64.cast(e);print single(-0.0)?;print single(4.0) catch e=>f64.cast(e);","80\n0\n81"],
  ["?x + 4 = 2; print x;", "-2"],
  [".25?x=1.; ?y=1.e-25; print x; print y;", "4\n1e-25"],
  ["each (?x-3.25)^4096=0 {print x;} 0=(?y-3.25)^4096; print y;", "3.25\n3.25"],
  ["each (?x^2-4)^12=0 {print x;} each 1+?z^2=0 {print z;}","-2\n2"],
  ["?x+f64.cast(4)=read; print x;", "252"],
  ["each {?x^2+1e-24=0; ?y=0;} {print x;print y;} print 42;", "42"],
  ["each ?x^2=0 {print x;} each ?y^2-6?y+9=0 {print y;}","0\n3"],
  ["each ?x^2-1e100?x+1=0 {print x;}","1e100\n1e-100"],
  ["?price = 1e-120; print price;", "1e-120"],
  ["each {?x0+?x1=3; ?x0-?x1=1;} {print x0;print x1;}", "2\n1"],
  ["2 = 4 + ?price; print price;", "-2"],
  ["each ?x^2 = 4 { print x; }", "-2\n2"],
  ["each {?x^2+?y^2=5; ?x?y=2} { print x; print y; }", "2\n1\n1\n2\n-2\n-1\n-1\n-2"],
  ["each complex ?z^2+1=0 {print z; print z.re; print z.im;}", "i\n0\n1\n-i\n0\n-1"],
  ["solve { ?x+?y=5; ?x-?y=1; } print x; print y;", "3\n2"],
  ["?a+?b=6; ?a-?b=4; print a; print b;", "5\n1"],
  ["each (?x-1)^4 * (?x+3)^2 = 0 {print x;}", ["1","-3"]],
  ["each ?x^2 = -1 {print x;} print 42;", "42"],
  ["each ?y^2=1 {each ?x^2=4 {print x+y;} print y;}", "-3\n1\n-1\n-1\n3\n1"],
  ["each i<300 {do first()?;} print first()?;", "-2"],
  ["print ambiguous() catch e=>f64.cast(e);print none() catch e=>f64.cast(e);","81\n80"],
  ["do quadratic(1.0,-5.0,6.0);", "3\n2"],
  ["print line(2.5)?; print line(1.25)?;", "-1.5\n-2.75"],
  ["do recurse(2);", "-1\n-1\n1\n1\n-1\n1"],
  ["2*(?x+1)=3; ?y/3=2; print x; print y;", "0.5\n6"],
  ["each -?x^2+1=0{print x;}", ["1","-1"]],
  ["each (-?x)^2=1{print x;}", ["1","-1"]],
  ["?x^500-?x^500+?x=8; print x; print 42 ^ 7;", "8\n45"],
  ["fit 42 == ?k ^ 7 => {print k;?x+4=2;print x;0;}", "45\n-2"],
  ["?x^3=8; print x;", "2"],
  ["each ?x^4=16 {print x;}","2\n-2"],
  ["a:=4; each i<3{ ?x+a=i;print x; a->a+1; }","-4\n-4\n-4"],
  ["?x=1.25e-2; print x; print x*2.0;", "0.0125\n0.025"],
  ["?x^2=4; print x;", /each/,81],
  ["?x^2=-1; print x;", /no isolated solution/,80],
  ["?x=?x; print x;", /unique answer/,81],
  ["?x=?x+1; print x;", /no isolated solution/,80],
  ["each { ?x^2=4; ?y^2=9; } { print x*x+y*y; }","13\n13\n13\n13"],
  ["each complex { ?x^2=-1; ?y=?x; } {print x.im*y.im;}", "1\n1"],
  ["each ?x^2+1=0 {print x;} ?x+4=2; print x;", "-2"]
]
// An invertible matrix on monomials can contain uneven weights,
// nonzero constants and mixed signs. Roots are distinct, so a zero
// coordinate must not double the cardinality of the product.
const evenColumns=Array.from({length:12},(_,i)=>"?v"+i+"^"+(2<<i)+"=a;").join("")
const systems=[
  // Dynamic circle / line intersections. Keep each reflected pair
  // together, including when the first name or row changes.
  ["s=1.0;t=5.0;each {?x+?y=s;?y^2+?x^2=t;} {print 10.0*x+y;}",["19","-8"]],
  ["s=1.0;t=5.0;each {t-?y^2=?x^2;?y+s=?x;} {print 10.0*x+y;}",["21","-12"]],
  ["s=1.0;each {?x-?y=s;?x?y=2;} {print 10.0*x+y;}",["21","-12"]],
  ["s=1.0;each {2=?y?x;?y+s=?x;} {print 10.0*x+y;}",["21","-12"]],
  ["s=2.0;solve {?x^2+?y^2=2;?x-?y=s;}print x;print y;","1\n-1"],
  ["s=2.0;each {?x+?y=s;?x^2+?y^2=2;} {print x+y;}","2"],
  ["s=2.0;each {?x+?y=s;?x^2+?y^2=1;} {print x;}print 9;","9"],
  ["s=2.0;solve {?x-?y=s;?x^2+?y^2=1;}print y;",/no isolated/,80],
  ["s=2.0;solve {?x-?y=s;?x^2+?y^2=4;}print y;",/unique answer/,81],
  ["t=0.0/0.0;each {?x+?y=0;?x^2+?y^2=t;} {print x;}",/nonfinite/,65],
  ["s=1.0;each {?x^2+?y^2=5;?x-?y=s;} {each {?u^2+?v^2=5;?u+?v=s;} {print 1000.0*x+100.0*y+10.0*u+v;}}",["2119","2092","-1181","-1208"]],
  ["a=1.0;each {?x^2-?y^2=3;?x-?y=a;} {print x;print y;}","2\n1"],
  ["s=1.0;each {?x^2+?y^2+?x?y=3;?x-?y=s;} {print x-y;}",["1","1"]],
  ["a=28.0;b=0.0;c=-8.0;each {?x^2+?y^3+?z^4=a;2?x^2-?y^3=b;?y^3-?z^4=c;}{print 100.0*x+10.0*y+z;}",
   ["222","218","-178","-182"]],
  ["a=48.0;b=8.0;c=-24.0;solve {?x^3+?y^3+?z^5=a;2?x^3-?y^3=b;?y^3-?z^5=c;}print x;print y;print z;","2\n2\n2"],
  ["a=-16.0;b=36.0;each {2?x^2+3?y^3=a;5?x^2-2?y^3=b;} {print 10.0*x+y;}",["18","-22"]],
  ["a=17.0;each {?x^3/3+?y^4/2=a;?x^3-?y^4=11;} {print 10.0*x+y;}",["32","28"]],
  ["a=1.0;each {?x^4096-?y^4095=0;?y^4095+?z^12=2;?z^12=a;} {print x*100.0+y*10.0+z;}",["111","109","-89","-91"]],
  ["each {?x^10+?y^11=2;?x^10-?y^11=0;?z^12=?y^11;} {print x*100.0+y*10.0+z;}",["111","109","-89","-91"]],
  ["a=24.0;each {?x^2+?y^3+?z^4=a;2?x^2-?y^3=-8;?y^3-?z^4=-8;} {print x+10.0*y+z;}",["22","18"]],
  ["a=4.0;each {?x^4=a;?y^3=1;?z^2=-1;} {print x;} print a;","4"],
  ["a=0.0;solve {?x^4=a;?y^3=-8;?z^2=a;} print x;print y;print z;","0\n-2\n0"],
  ["a=3.0;each {2?x^2+?y=a;?y=1;?z^2=4;} {each ?p^2=1 {print 10.0*x+z+p;}}",["7","9","11","13","-7","-9","-11","-13"]],
  ["a=1.0;n:=0;each {"+evenColumns+"} {n->n+1;} print n;","4096"],
  ["a=4.0;solve {?x^4=a;?y^3=1;?z^2=-1;} print z;",/no isolated/,80],
  ["a=2.0;solve {?x^4=a;?y^3=1;?z^2=1;} print y;",/unique answer/,81],
  ["a=0.0/0.0;each {?x^5=a;?y^4=1;?z^2=1;} {print z;}",/invalid equation/,65],
  ["a=f64.fromBits(1);each {3?x^4=a;?y^4=1;?z^2=1;} {print z;}",/limit exceeded or result out of range/,75],
  ["a=1e308;each {?x^3+3?y^4=0;?y^4=a;?z^2=1;} {print z;}",/limit exceeded or result out of range/,75],
]
const program=cases=>`
sparse(b:f64,c:f64)? noalloc = { ?x^8+b?x^4+c=0; 1; }
monic(a:f64,b:f64)? noalloc = {
    each ?x^2+a*?x+b=0 { print x; }
    0;
}
mixed(a:f64,b:f64)? noalloc = {
    solve { ?x+?y=a; ?x-?y=b; }
    print x; print y; 0;
}
symmetric(a:f64,b:f64)? noalloc = {
    each { ?x+?y=a; ?x?y=b; } { print x; print y; }
    0;
}
triangle(a:f64,b:f64,c:f64)? noalloc = {
    solve {?x+?y=a; ?y+?z=b;?z+?x=c;}
    print x;print y;print z;
    0;
}
squares(v:f64)? noalloc = { each ?s^2 = v {print s;} 0; }
single(v:f64)? noalloc = { ?s^2 = v; s; }
tiny(v:f64)? noalloc = {
    solve {?x+?y=v; ?y+?z=v; ?z+?x=v;}
    x==5e-281 and y==5e-281 and z==5e-281 => 42;
    0;
}
weights(a:f64,b:f64)? noalloc = {
    solve {?x-2?y=a; ?x+2?y=b;}
    print x;print y;
    0;
}
divisor(v:f64)? = { ?x+0.0*(1.0/v)=1; x; }
line(n:f64)? = { ?x+4=n; x; }
quadratic(a:f64,b:f64,c:f64) = { each a*?x^2+b*?x+c=0 {print x;} 0; }
first()? = {each ?x^2=4 { x<0.0=>x; } fail 89;}
ambiguous()? = { ?x^2=4; x; }
none()? = { ?x^2=-1; x; }
recurse(n) = {n==0=>0; each ?x^2=1 {print x;do recurse(n-1);}0;}
main={ test=read;
${cases.map(([body],i)=>'    test == '+i+' => { '+body+' 0; }').join("\n")}
    99;
}`
const rejected=[
  ["?x+?y=1;","one equation per unknown"],
  ["solve {?x=0;?x=1;}","one equation per unknown"],
  ["(?x-1)^4095(?x-2)(?x-3)=0;","integer literal"],
  ["(?x-1)(?x-2)(?x-3)/0=0;","nonzero known number"],
  ["?x^4096*?x=0;","integer literal"],
  ["?x^4097=1;","integer literal"],
  ["?x^-1=1;","integer literal"],
  ["?x^1.2=1;","integer literal"],
  ["?x=.1e-500;","range"],
  ["?x=1e-500;","range"],
  ["?x=(1e-300*1e-300);","range"],
  ["?x=1e500;","range"],
  ["?x=.;","polynomial"],
  ["?x=1..;","polynomial"],
  ["?x=.2e;","range"],
  ["?x^2^3=1;","integer literal"],
  ["?x/0=1;","nonzero known number"],
  ["2/?x=1;","nonzero known number"],
  ["?x==1;","polynomial"],
  ["?x+4=2;x->8;","read-only"],
  ["each ?x^2=4 {print x;} print x;","unknown name"],
  ["x=1; ?x+4=2;","duplicate name"],
  ["?x+missing=2;","unknown name"],
  ["solve { 2=3; }","polynomial"],
  ["?x+4=2;do ::Std.Roots._pop();",""],
]
export function verifySymbolic({all,directCompile,seedCompile,execute}) {
  let passed=0
  for(const group of [progressions,cases,systems])for(const target of all)for(const release of [false,true]) {
    assert(group.length<=256)
    const source=program(group)
    const opts={stdlib:pkg,release}
    const image=Buffer.from(directCompile(source,target,opts))
    if(seedCompile) assert(image.equals(Buffer.from(seedCompile(source,target,opts))),
                           "equation seed mismatch "+target+" release="+release)
    const app=target==="wasm32"?null:machine(target,image)
    for(const [i,[body,want,expected=0]] of group.entries()) {
      const input=Buffer.from([i])
      let native
      try { native=app&&app(input,{maxSteps:30000000}) }
      catch (error) { throw new Error(target+" release="+release+" "+body,{cause:error}) }
      const [code,out]=native?[native.status,native.stdout]:execute(image,input)
      const label=target+" release="+release+" "+body
      assert.equal(code,expected,label)
      if(typeof want==="string") assert.equal(out.toString(),want+"\n",label)
      else if(Array.isArray(want)) assert.deepEqual(out.toString().trimEnd().split("\n").sort(),[...want].sort(),label)
      else assert.match(out.toString(),want,label)
      passed++
    }
  }
  // These must fit in 32 static buffers. Independent equations in
  // different scopes should never request the large system module.
  const locals = Array.from({length:20},(_,i)=>"buffer b"+i+"[1]:u32;").join("\n")
  const separate = locals+"\nf()={?z=1; z;} main={?x=2;?y=x+f();print y;each ?t^2=4{print t;}0;}"
  for(const code of [
    separate,
    "main={each {?x^2=4;?y^2=9;} {print x*x+y*y;}0;}",
    "main={each ?x=1{print x;} solve // group\n { ?x=1; ?y=2; } print y;0;}",
    "main={?x + // ; }\n?y=3; 2?x-?y=3; print x;0;}"
  ]) {
    const image=Buffer.from(directCompile(code,"wasm32",{stdlib:pkg,release:true}))
    if(seedCompile) assert(image.equals(Buffer.from(seedCompile(code,"wasm32",{stdlib:pkg,release:true}))),code)
    const [status,stdout]=execute(image)
    assert.equal(status,0,code)
    if(code===separate) assert.equal(stdout.toString(),"3\n-2\n2\n")
  }
  // A package from before the optional solvers still supports
  // these equations through the general polynomial and system routes.
  const prior=packStandard(unpack(pkg).map(src=>Buffer.from(src.toString().replace("_fac(","_alt(").replace("_sym(","_oth(").replace("_nth(","_old(").replace("_cir(","_arc(")))).bytes
  assert(!prior.equals(pkg))
  const old="main={each (?x-1)(?x-2)(?x-3)=0 {print x;} 0;}"
  for(const compile of [directCompile,seedCompile].filter(Boolean)) {
    const [status,out]=execute(compile(old,"wasm32",{stdlib:prior,release:true}))
    assert.equal(status,0)
    assert.deepEqual(out.toString().trimEnd().split("\n").sort(),["1","2","3"])
    const power="main={a=2.0;b=16.0;a?x^3=b;print x;0;}"
    const [powerCode,powerOut]=execute(compile(power,"wasm32",{stdlib:prior,release:true}))
    assert.equal(powerCode,0)
    assert.equal(powerOut.toString(),"2\n")
    const priorSystem="main={s=5.0;p=2.0;each {?x^2+?y^2=s;?x?y=p;} {print x*y;} 0;}"
    const [code,stdout]=execute(compile(priorSystem,"wasm32",{stdlib:prior,release:true}))
    assert.equal(code,0)
    assert.equal(stdout.toString(),"2\n2\n2\n2\n")
    const circle="main={t=5.0;s=1.0;each {?x^2+?y^2=t;?x-?y=s;} {print 10.0*x+y;} 0;}"
    const [cc,points]=execute(compile(circle,"wasm32",{stdlib:prior,release:true}))
    assert.equal(cc,0)
    assert.deepEqual(points.toString().trimEnd().split("\n").sort(),["-12","21"])
  }
  for(const [body,reason] of rejected) {
    for(const compile of [directCompile,seedCompile].filter(Boolean))
      assert.throws(()=>compile("main={"+body+"0;}","check",{stdlib:pkg}),new RegExp(reason),body)
  }
  console.log("ok ",passed,"symbolic equation runs and",rejected.length,"rejected programs")
}

// Introducing a marker can add a package to an existing edit session.
// Changing the number of unknowns also changes the compiled dependency list.
export async function verifyEquationSessions({directCompile,selfWasm}) {
  const opts = {stdlib:pkg}
  const edits = [
    "x = 2; print x;",
    "?x = 2; print x;",
    "?x + 4 = 2; print x;",
    "?x + 4 = 5; print x;",
    "each ?x^2 = 4 {print x;}",
    "each {?x+?y=8; ?x-?y=4;} {print x;print y;}",
    "each {?x+?y=8; ?x?y=12;} {print x;print y;}",
    "each complex ?z^2+1=0 {print z;}",
    "b=5.0;c=4.0;each ?x^4094-b?x^2047+c=0 {print x;}",
    "b=5.0;c=4.0;each ?x^4096-b?x^2048+c=0 {print x;}",
    "?x=1;?y=x+3;print y;",
    "solve {?x=1;?y=3;}print y;",
    "?x+?y=1;2?x-?y=2;print x;",
    "each (?x-0.1)^6=0 {print x;}",
    "each (?x-1)(?x-2)(?x-3)=0 {print x;}",
    "each (?x-1)(?x-2)(?x-3)=6 {print x;}",
    "each {?x^2=4;?x+?y=6;}{print x;print y;}",
    "each complex {?x^2=-4;?x+?y=6;}{print y;}",
    "each {?x^2 + ?y^2 = 20000000000000002; ?x?y = 9999999999999999;} {print x;print y;}",
    "a=-5.0;b=-6.0;each complex {?x?y=a;?x^2+?y^2=b;} {print x;print y;}",
    "each {?x^2 + ?y^2=17; ?x?y=1;} {print x;print y;}",
    "a=1.0;each {?x^2+?y^3=2;?x^2-?y^3=0;?z^4096=a;} {print z;}",
    "a=0.0;each {?x^2+?y^3=2;?x^2-?y^3=0;?z^4096=a;} {print z;}",
    "x = 2; print x;"
  ]
  const host = new URL("../bin/jalc"+(process.platform==="win32"?".exe":""),import.meta.url)
  let checks = 0
  for (const target of ["wasm32","macos-arm64","linux-x64"]) {
    const images = edits.map(body=>Buffer.from(directCompile("main={"+body+"0;}",target,opts)))
    for (const open of [
      ()=>openSession(selfWasm,target,opts),
      ...target==="wasm32"?[()=>openWorkerSession(selfWasm,target,opts)]:[],
      ...existsSync(host)?[()=>openNativeSession(target,opts)]:[]
    ]) {
      const session=await open()
      try {
        for (const [i,body] of edits.entries()) {
          const r = i === 0 ? await session.compile("main={"+body+"0;}") :
            i === 1 ? await session.edit(6,0,"?") :
            await session.edit(6,edits[i-1].length,body)
          assert(Buffer.from(r.bytes).equals(images[i]),target+" edit "+i+" "+body)
          assert(Buffer.from((await session.repeat()).bytes).equals(images[i]),target+" repeat "+i)
          if(i===6) {
            await assert.rejects(session.edit(6,body.length,"?x/0=1;"),/nonzero/)
            assert(Buffer.from((await session.repeat()).bytes).equals(images[i]),target+" after invalid edit")
            assert(Buffer.from((await session.restart()).bytes).equals(images[i]),target+" restart "+i)
          }
          checks++
        }
      } finally {await session.close()}
    }
  }
  console.log("ok ",checks,"symbolic edits, repeats, recovery and restarts")
}
