/** Client display only. Full completion dates remain in the saved evidence. */
export function workMonthLabel(value: string): string {
  const match=/^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(value);
  if(!match)return 'Date not recorded';
  const months=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  return `${months[Number(match[2])-1]}, ${match[1]}`;
}
