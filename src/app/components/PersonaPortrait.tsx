import type { Persona } from "@/lib/avatar/persona";

// Original, geometric illustrated portraits. The same renderer is used at
// preview and sidebar sizes, so no image upload or third-party service is needed.
export default function PersonaPortrait({persona:p,className="",label="Personal avatar"}:{persona:Persona;className?:string;label?:string}){
  const face=p.face==="round"?"M28 49 Q28 19 60 19 Q92 19 92 49 L90 73 Q85 98 60 99 Q35 98 30 73Z":p.face==="square"?"M30 45 Q30 20 60 20 Q90 20 90 45 L90 78 Q90 96 72 99 L48 99 Q30 96 30 78Z":"M30 46 Q30 18 60 18 Q90 18 90 46 L87 74 Q81 99 60 103 Q39 99 33 74Z";
  const hair=p.hairColor, skin=p.skin;
  const eye=(x:number)=>p.eyes==="smile"?<path d={`M${x-5} 61 Q${x} 54 ${x+5} 61`} fill="none" stroke="#28242A" strokeWidth="2.3" strokeLinecap="round"/>:<g><ellipse cx={x} cy="60" rx={p.eyes==="round"?6:7} ry={p.eyes==="round"?6:4.5} fill="#FFF9F2"/><circle cx={x} cy="60" r="3.5" fill={p.eyeColor}/><circle cx={x+1} cy="59" r="1" fill="#FFFFFF"/></g>;
  const brow=(x:number)=> <path d={p.brows==="straight"?`M${x-6} 51 H${x+6}`:`M${x-6} 52 Q${x} 47 ${x+6} 51`} stroke={hair} strokeWidth={p.brows==="bold"?4:2.5} fill="none" strokeLinecap="round"/>;
  return <svg viewBox="0 0 120 120" className={className} role="img" aria-label={label} xmlns="http://www.w3.org/2000/svg">
    <rect width="120" height="120" rx="23" fill={p.background}/>
    <circle cx="60" cy="58" r="48" fill="#FFFFFF" opacity=".22"/>
    {(p.hair==="long"||p.hair==="bob")&&<path d={p.hair==="long"?"M22 44 Q20 8 60 9 Q100 8 98 45 L103 109 H17Z":"M22 45 Q20 10 60 10 Q100 10 98 45 L97 88 Q80 95 60 88 Q40 95 23 88Z"} fill={hair}/>}
    {p.hair==="bun"&&<circle cx="70" cy="15" r="14" fill={hair}/>}
    <path d="M11 120 Q13 95 47 94 H73 Q107 95 109 120Z" fill={p.shirtColor}/>
    <path d="M49 88 H71 V99 Q60 110 49 99Z" fill={skin}/>
    <path d="M49 88 H71 V95 Q60 100 49 95Z" fill="#554030" opacity=".12"/>
    {p.shirt==="collar"&&<g fill="#FFF" opacity=".8"><path d="M46 94 L60 104 L49 113 L40 98Z"/><path d="M74 94 L60 104 L71 113 L80 98Z"/></g>}
    {p.shirt==="hoodie"&&<g fill="none" stroke="#FFFFFF" strokeOpacity=".65" strokeWidth="2.5"><path d="M35 99 Q60 120 85 99"/><path d="M53 108 V118 M67 108 V118"/></g>}
    <ellipse cx="29" cy="63" rx="7" ry="10" fill={skin}/><ellipse cx="91" cy="63" rx="7" ry="10" fill={skin}/>
    <path d={face} fill={skin}/>
    <ellipse cx="40" cy="72" rx="7" ry="3.5" fill="#C95B59" opacity=".14"/><ellipse cx="80" cy="72" rx="7" ry="3.5" fill="#C95B59" opacity=".14"/>
    {p.hair!=="bald"&&<g fill={hair}>
      {p.hair==="crop"&&<path d="M28 49 L24 41 Q23 9 60 10 Q97 10 96 41 L90 49 L86 32 Q61 39 35 31Z"/>}
      {p.hair==="sweep"&&<path d="M28 52 Q15 33 26 20 Q34 9 61 9 Q88 6 97 30 L90 50 L84 27 Q62 43 35 36Z"/>}
      {p.hair==="curls"&&<><path d="M28 51 Q18 15 60 10 Q102 15 92 51 L85 37 Q62 42 35 36Z"/>{[30,43,57,71,85].map((x,i)=><circle key={x} cx={x} cy={i%2?18:26} r="13"/>)}</>}
      {(p.hair==="long"||p.hair==="bob")&&<path d="M25 52 Q16 8 60 8 Q104 8 95 52 L86 34 Q63 36 54 18 Q46 37 34 40Z"/>}
      {p.hair==="bun"&&<path d="M27 51 Q19 13 58 10 Q98 10 94 51 L87 34 Q58 15 34 36Z"/>}
    </g>}
    {brow(44)}{brow(76)}{eye(44)}{eye(76)}
    <path d="M59 62 L55 72 Q60 75 65 72" stroke="#5F4036" strokeOpacity=".5" strokeWidth="1.8" fill="none" strokeLinecap="round"/>
    {(p.beard==="full"||p.beard==="stubble")&&<path d="M32 72 Q35 103 60 103 Q85 103 88 72 Q81 88 73 84 Q60 77 47 84 Q39 88 32 72Z" fill={hair} opacity={p.beard==="stubble"?".28":"1"}/>}
    {(p.beard==="mustache"||p.beard==="full")&&<path d="M60 77 Q51 70 44 80 Q52 84 60 80 Q68 84 76 80 Q69 70 60 77Z" fill={hair}/>}
    <path d="M52 86 Q60 91 68 86" fill="none" stroke="#723D39" strokeWidth="2.5" strokeLinecap="round"/>
    {p.glasses!=="none"&&<g fill="#FFFFFF" fillOpacity=".12" stroke="#31323D" strokeWidth="2.8">{[44,76].map(x=>p.glasses==="round"?<circle key={x} cx={x} cy="60" r="12"/>:<rect key={x} x={x-13} y="50" width="26" height="20" rx="5"/>)}<path d="M56 59 Q60 55 64 59 M31 58 L27 56 M89 58 L93 56" fill="none"/></g>}
    {p.earrings!=="none"&&[28,92].map(x=>p.earrings==="studs"?<circle key={x} cx={x} cy="72" r="2.6" fill="#E3C277" stroke="#9A743D" strokeWidth=".7"/>:<ellipse key={x} cx={x} cy="76" rx="3.6" ry="6" fill="none" stroke="#E3C277" strokeWidth="2.5"/>)}
    {p.hat==="beanie"&&<g><path d="M23 33 Q22 5 60 4 Q98 5 97 33Z" fill={p.shirtColor}/><rect x="21" y="27" width="78" height="11" rx="4" fill={p.shirtColor}/><path d="M24 32 H96" stroke="#FFFFFF" strokeOpacity=".4" strokeWidth="2"/></g>}
    {p.hat==="cap"&&<g><path d="M24 33 Q25 9 60 9 Q94 10 96 33Z" fill={p.shirtColor}/><path d="M24 32 Q60 27 104 33 Q110 38 100 40 H27Z" fill={p.shirtColor}/><path d="M60 10 V31" stroke="#FFF" strokeOpacity=".35" strokeWidth="2"/></g>}
  </svg>;
}
