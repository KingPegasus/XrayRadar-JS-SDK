// React Native defines __DEV__ globally; default tests to release behaviour.
(globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
