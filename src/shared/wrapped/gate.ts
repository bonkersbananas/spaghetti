/** The story is over at the end of January 6, 2027, Stockholm time: the server, the way in and the page all ask here. */
export const WRAPPED_UNTIL = Date.parse("2027-01-07T00:00:00+01:00");

export const wrappedIsOn = (now: number) => now < WRAPPED_UNTIL;
