import { createContext, useContext, useState } from 'react';

const MigrationContext = createContext(null);

const initial = {
  step: 1,
  openshiftConn: null,
  gitConn: null,
  portainerConn: null,
  sourceNamespace: null,
  targetNamespace: null,
  workloads: [],
  selectedWorkloads: [],
  preflightResults: null,
  translatedManifests: {},
  migrationId: null,
  migrationName: ''
};

export function MigrationProvider({ children }) {
  const [state, setState] = useState(initial);

  function update(patch) {
    setState(s => ({ ...s, ...patch }));
  }

  function reset() {
    setState(initial);
  }

  return (
    <MigrationContext.Provider value={{ state, update, reset }}>
      {children}
    </MigrationContext.Provider>
  );
}

export function useMigration() {
  return useContext(MigrationContext);
}
