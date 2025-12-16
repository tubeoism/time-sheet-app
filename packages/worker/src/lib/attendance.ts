
export interface Shift {
    id: number;
    start_time: string; // "08:30"
    end_time: string; // "17:30"
    grace_period_minutes: number;
    break_duration_minutes: number;
}

export function parseTime(timeStr: string): number {
    const [hours, minutes] = timeStr.split(':').map(Number);
    return hours * 60 + minutes;
}

export function calculateLateMinutes(checkInDate: Date, shift: Shift): number {
    const shiftStartMinutes = parseTime(shift.start_time);
    const checkInMinutes = checkInDate.getHours() * 60 + checkInDate.getMinutes();

    // Late if check-in is after start + grace
    // e.g. Start 08:30, Grace 15 => 08:45. Check-in 08:46 is 1 min late?
    // Usually late is calculated from strict start time if grace is exceeded.
    // "You are late" threshold = start + grace.
    // Late minutes amount = checkIn - start.
    
    // Let's assume standard logic: If > Start + Grace, Late = CheckIn - Start.
    // If <= Start + Grace, Late = 0.
    
    if (checkInMinutes > shiftStartMinutes + shift.grace_period_minutes) {
        return checkInMinutes - shiftStartMinutes;
    }
    return 0;
}

export function calculateEarlyMinutes(checkOutDate: Date, shift: Shift): number {
    const shiftEndMinutes = parseTime(shift.end_time); // "17:30" -> 1050
    const checkOutMinutes = checkOutDate.getHours() * 60 + checkOutDate.getMinutes();

    if (checkOutMinutes < shiftEndMinutes) {
        return shiftEndMinutes - checkOutMinutes;
    }
    return 0;
}

export function calculateWorkMinutes(firstIn: Date, lastOut: Date, shift: Shift): number {
    const startMs = firstIn.getTime();
    const endMs = lastOut.getTime();
    const durationMs = endMs - startMs;
    const durationMinutes = Math.floor(durationMs / 1000 / 60);

    // Simple Net Work: Duration - Break
    // Real logic might need to check if duration covers break time
    // For now: Math.max(0, durationMinutes - shift.break_duration_minutes)
    return Math.max(0, durationMinutes - shift.break_duration_minutes);
}
