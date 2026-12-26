// Server settings, named like their environment variables. They come from the environment.
// An add-on may put values of its own in front. A name it returns counts even when its value is
// undefined: that setting is then switched off, whatever the environment says.
export type SettingValues = Record<string, string | undefined>;

let own: (() => SettingValues) | undefined;

export function setSettingsSource(source: (() => SettingValues) | undefined) {
  own = source;
}

export function setting(name: string): string | undefined {
  const values = own?.();
  return values && name in values ? values[name] : process.env[name];
}

// Everything at once, for checks that look at many settings.
export function effectiveSettings(): SettingValues {
  return { ...process.env, ...own?.() };
}
