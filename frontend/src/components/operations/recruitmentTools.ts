import type { WorkerOption } from "@/lib/operations";

type Profile = WorkerOption & {skills?:string;experience?:string;previous_experience?:string};
export function matchesProfile(person:Profile, search:string){
  const text=[person.full_name,person.mobile,person.education,person.experience,person.previous_experience,person.skills].join(" ").toLocaleLowerCase();
  return person.status!=="Archived" && search.trim().toLocaleLowerCase().split(/\s+/).every(word=>text.includes(word));
}
export function sharedPhone(people:Profile[], selected?:Profile){
  const phone=(value?:string)=>value?.replace(/\D/g,"").slice(-10);
  const key=phone(selected?.mobile);
  return key?.length===10 ? people.filter(p=>p.id!==selected?.id && phone(p.mobile)===key).length : 0;
}
type EventRow={stage:string;interview_date:string;joining_date:string;follow_up_date:string};
export function upcoming<T extends EventRow>(records:T[],today:string){
  const limit=new Date(Date.parse(today)+6*86400000).toISOString().slice(0,10);
  return records.flatMap(row=>{
    if(["Joined","Rejected","Withdrawn"].includes(row.stage))return [];
    const events=[{date:row.follow_up_date,label:"Follow-up",row}];
    if(row.stage==="Interview")events.push({date:row.interview_date,label:"Interview",row});
    if(row.stage==="Joining Scheduled")events.push({date:row.joining_date,label:"Joining",row});
    return events.filter(e=>e.date && e.date>=today && e.date<=limit);
  }).sort((a,b)=>a.date.localeCompare(b.date));
}
