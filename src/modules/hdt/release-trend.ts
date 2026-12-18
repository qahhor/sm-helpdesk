type Window={complete:boolean;affected:number;total:number};

export function impactDelta(before:Window,after:Window){
  if(!before.complete||!after.complete)return null;
  const points=before.total&&after.total?100*(after.affected/after.total-before.affected/before.total):null;
  return {count:after.affected-before.affected,points};
}
