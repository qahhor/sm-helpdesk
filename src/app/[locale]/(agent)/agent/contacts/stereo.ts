/** Для синтетического двухканального WAV. При смешении или обрезке отметку оставляем человеку. */
export function stereoIntervals(left:Float32Array,right:Float32Array,hz:number) {
  if (!Number.isInteger(hz)||hz<1||left.length!==right.length||!left.length||left.length>300*hz) return null;
  const parts:Array<{speaker:'client'|'staff';from:number;to:number}>=[];
  for(let i=0;i<left.length;i+=hz){
    const energy=(track:Float32Array)=>{
      let sum=0;
      for(let j=i;j<Math.min(i+hz,track.length);j++) sum+=track[j]!**2;
      return sum/hz>0.0001;
    };
    const a=energy(left), b=energy(right);
    if(a && b) return null;
    if(!a && !b) continue;
    const speaker=a?'client':'staff';
    const prev=parts.at(-1);
    if(prev?.speaker===speaker && prev.to===i/hz) prev.to++;
    else parts.push({speaker,from:i/hz,to:i/hz+1});
    if(parts.length>60) return null;
  }
  return new Set(parts.map(p=>p.speaker)).size===2 ? parts : null;
}
