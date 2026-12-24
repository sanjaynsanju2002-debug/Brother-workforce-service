export type Attempt = {day:string; name:string; at:string; assignment:string; shift?:string};

export function correction(attempt:Attempt) {
  const status = attempt.name === "report-absent" ? "Absent" : attempt.name === "check-out/half-day" ? "Half-day" : "Present";
  return {kind:"Correction", attendance_date:attempt.day, status,
    reason:"Unconfirmed "+attempt.name+" at "+attempt.at+" (device time, unverified)"+(attempt.shift?" · "+attempt.shift:"")+". Please compare with the shift register."};
}

const prefix="bws-review-v1:";
export function persist(item:Attempt){
  try{
    localStorage.setItem(prefix+item.assignment,JSON.stringify(item));
    return true;
  }catch{return false;}
}
export function discard(id:string){
  try{localStorage.removeItem(prefix+id);}catch{/* storage unavailable */}
}
export function recover(id:string){
  try{
    const raw=localStorage.getItem(prefix+id);
    if(!raw)return;
    const a=JSON.parse(raw);
    if(a.assignment===id && /^\d{4}-\d\d-\d\d$/.test(a.day) &&
      ["report-absent","check-in","check-out","check-out/half-day"].includes(a.name) &&
      Math.abs(Date.now()-Date.parse(a.at))<7*86400000)return a as Attempt;
    discard(id);
  }catch{discard(id);}
}
export type Site={latitude:number;longitude:number;radius:number};
export function proximity(site:Site,pos:Pick<GeolocationCoordinates,"latitude"|"longitude"|"accuracy">){
  const rad=Math.PI/180;
  const a=Math.sin((site.latitude-pos.latitude)*rad/2)**2+Math.cos(site.latitude*rad)*Math.cos(pos.latitude*rad)*Math.sin((site.longitude-pos.longitude)*rad/2)**2;
  const distance=12742000*Math.asin(Math.min(1,Math.sqrt(a)));
  if(distance+pos.accuracy<=site.radius)return "Inside the worksite area";
  if(distance-pos.accuracy>site.radius)return "Outside the worksite area. Check with your supervisor.";
  return "Location accuracy is too low to confirm.";
}
