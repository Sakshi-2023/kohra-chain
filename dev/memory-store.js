// Stands in for DynamoDB on your laptop. Forgets everything when the server stops.
module.exports = function memoryStore() {
  const buses = new Map();
  return {
    list: async (room) => [...buses.values()].filter((bus) => bus.room === room),
    save: async (bus) => {
      const key = `${bus.room}/${bus.bus}`;
      if (buses.get(key)?.t >= bus.t) return false;
      buses.set(key, bus);
      return true;
    },
  };
};
