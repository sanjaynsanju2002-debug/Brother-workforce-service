export type Attempt = {day:string; name:string; at:string; assignment:string; shift?:string};

export function correction(attempt:Attempt) {
  const status = attempt.name === "report-absent" ? "Absent" : attempt.name === "check-out/half-day" ? "Half-day" : "Present";
  return {kind:"Correction", attendance_date:attempt.day, status,
    reason:"Unconfirmed "+attempt.name+" at "+attempt.at+" (device time, unverified)"+(attempt.shift?" · "+attempt.shift:"")+". Please compare with the shift register."};
}
