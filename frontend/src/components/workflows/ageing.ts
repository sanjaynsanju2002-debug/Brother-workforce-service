export const bands=["Current","1–30 days","31–60 days","61–90 days","Over 90 days","No due date"];
export function age(today:string,due:string|null){
  if(!due || !Number.isFinite(Date.parse(due)))return 5;
  const days=(Date.parse(today)-Date.parse(due))/86400000;
  return days<=0?0:days<=30?1:days<=60?2:days<=90?3:4;
}
export function total(rows:{amount:string}[]){
  const paise=rows.reduce((sum,row)=>sum+Math.round(Number(row.amount)*100),0);
  return (paise/100).toFixed(2);
}
