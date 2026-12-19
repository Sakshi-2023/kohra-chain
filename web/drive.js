// A simulated bus on a simplified 165 km expressway. km 0 is Greater Noida, km 165 is Agra.
// It stands in for the phone's GPS, so nobody has to test on a real road.
const CRUISE = 60; // km/h
const CAREFUL = 20; // km/h, once the driver has heard a warning
const BRAKING = 15; // km/h lost each second
const SPEEDING_UP = 8; // km/h gained each second

export const STARTS = {
  front: { km: 42, dir: 1 },
  behind: { km: 40, dir: 1 },
  past: { km: 44, dir: 1 },
  opposite: { km: 43, dir: -1 },
};

export function createDrive(start) {
  const bus = { ...STARTS[start], speed: CRUISE, braking: false, warned: false };
  let last = performance.now();
  return {
    bus,
    tick() {
      const now = performance.now();
      const seconds = (now - last) / 1000;
      last = now;
      const target = bus.braking ? 0 : bus.warned ? CAREFUL : CRUISE;
      bus.speed = bus.speed > target ? Math.max(target, bus.speed - BRAKING * seconds) : Math.min(target, bus.speed + SPEEDING_UP * seconds);
      bus.km = Math.min(165, Math.max(0, bus.km + (bus.dir * bus.speed * seconds) / 3600));
    },
  };
}
