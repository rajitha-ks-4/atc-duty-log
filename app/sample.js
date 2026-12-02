// Example data: the spec's November 2026 test case (section 13) with a placeholder
// name, so a first-time viewer sees the app working. "Start fresh" in Settings clears it.

export function sampleState() {
  const L = (id, date, turn, actualOn = null) => ({
    id, date, turn, actualOn, actualOff: null, location: 'Approach Control Center', reason: '', remarks: '',
  });
  return {
    version: 1,
    isSample: true,
    employee: {
      name: 'Sample Controller', epfNo: '0000', designation: 'Air Traffic Controller',
      costCenter: '', salaryScale: '', employer: '',
      otParticulars: 'Air Traffic Control duties at Colombo Approach Control Center',
    },
    locations: [
      { name: 'Approach Control Center', desc: 'ATC duties at CACC' },
      { name: 'Tower', desc: 'ATC duties at Tower' },
      { name: 'PANS-OPS Office', desc: 'PANS-OPS duties' },
      { name: 'Meeting', desc: 'Meeting' },
      { name: 'Training', desc: 'Training' },
      { name: 'Simulator', desc: 'Simulator duties' },
      { name: 'Other', desc: 'Other duties' },
    ],
    otDefaults: { description: 'ATC duties at CACC', reason: 'Staff shortage' },
    months: {
      '2026-11': {
        firstDayTurn: '2026-11-04',
        publicHolidays: ['2026-11-24'],
        monthEnd: {
          days: {
            '2026-11-13': { absent: 'Leave' }, '2026-11-16': { absent: 'Leave' }, '2026-11-17': { absent: 'Leave' },
            '2026-11-20': { absent: 'Leave' }, '2026-11-21': { absent: 'Leave' },
          },
          extras: {
            s6: { useAs: 'RC', replaces: '2026-11-25' },
            s8: { useAs: 'OT' },
            s10: { useAs: 'RC', replaces: '2026-11-12' },
          },
        },
      },
    },
    log: [
      L('s1', '2026-11-01', 'Night'), L('s2', '2026-11-04', 'Day'), L('s3', '2026-11-05', 'Day', '09:00'),
      L('s4', '2026-11-05', 'Night'), L('s5', '2026-11-08', 'Day', '10:00'), L('s6', '2026-11-08', 'Night'),
      L('s7', '2026-11-09', 'Night'), L('s8', '2026-11-10', 'Day'), L('s9', '2026-11-22', 'Night', '19:30'),
      L('s10', '2026-11-23', 'Day'), L('s11', '2026-11-24', 'Day', '09:30'), L('s12', '2026-11-28', 'Day'),
      L('s13', '2026-11-28', 'Night'), L('s14', '2026-11-29', 'Night'),
    ],
    ui: { month: '2026-11', tab: 'log' },
  };
}
