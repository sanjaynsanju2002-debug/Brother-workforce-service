export const workingShifts = ["General", "Morning", "Afternoon", "Night"] as const;
export const assignmentShifts = [...workingShifts, "Rotational"] as const;

export type WorkingShift = (typeof workingShifts)[number];
export type ShiftName = (typeof assignmentShifts)[number];
