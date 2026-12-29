"use client";
import PersonaPortrait from "./PersonaPortrait";
import { personaOptions, randomPersona, defaultPersona, type Persona } from "@/lib/avatar/persona";
type Field = keyof typeof personaOptions;
const groups:{label:string;fields:{key:Field;label:string}[]}[]=[
  {label:"Face",fields:[{key:"face",label:"Face shape"},{key:"skin",label:"Skin tone"},{key:"eyes",label:"Eyes"},{key:"eyeColor",label:"Eye color"},{key:"brows",label:"Eyebrows"}]},
  {label:"Hair",fields:[{key:"hair",label:"Hairstyle"},{key:"hairColor",label:"Hair color"},{key:"beard",label:"Facial hair"}]},
  {label:"Accessories",fields:[{key:"glasses",label:"Glasses"},{key:"earrings",label:"Earrings"},{key:"hat",label:"Headwear"}]},
  {label:"Style",fields:[{key:"shirt",label:"Clothing"},{key:"shirtColor",label:"Clothing color"},{key:"background",label:"Background"}]},
];
export default function PersonaEditor({value,onChange,disabled}:{value:Persona;onChange:(p:Persona)=>void;disabled:boolean}){
  return <div className="space-y-4">
    <div className="sticky top-0 z-10 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
      <div className="mx-auto size-36 overflow-hidden rounded-3xl shadow-sm sm:size-44"><PersonaPortrait persona={value} className="size-full"/></div>
      <div className="mt-3 flex justify-center gap-2">
        <button disabled={disabled} type="button" onClick={()=>onChange(randomPersona())} className="rounded-xl bg-(--quarteary) px-3 py-2 text-sm font-semibold text-white">Randomize</button>
        <button disabled={disabled} type="button" onClick={()=>onChange({...defaultPersona})} className="rounded-xl border px-3 py-2 text-sm font-semibold">Reset</button>
      </div>
    </div>
    {groups.map(group=><section className="space-y-3 rounded-2xl bg-gray-50 p-3" key={group.label}>
      <h3 className="font-bold text-gray-800">{group.label}</h3>
      {group.fields.map(({key,label})=>{
        const values:readonly string[]=personaOptions[key];
        const colors=values[0].startsWith("#");
        return <fieldset key={key} disabled={disabled}>
          <legend className="mb-1.5 text-xs font-semibold text-gray-600">{label}</legend>
          <div className="flex flex-wrap gap-2">{values.map(v=><button key={v} type="button" aria-label={colors?`${label} ${v}`:v} aria-pressed={value[key]===v} onClick={()=>onChange({...value,[key]:v})}
            className={colors?`size-10 rounded-full border-2 ${value[key]===v?"border-gray-900 ring-2 ring-gray-400 ring-offset-2":"border-white"}`:`rounded-lg border px-3 py-2 text-xs font-semibold capitalize ${value[key]===v?"border-(--quarteary) bg-(--quarteary) text-white":"border-gray-200 bg-white text-gray-700"}`}
            style={colors?{backgroundColor:v}:undefined}>{colors?<span className="sr-only">{v}</span>:v}</button>)}</div>
        </fieldset>;
      })}
    </section>)}
  </div>;
}
