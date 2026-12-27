export interface Device {
  id: string;
  name: string;
  imageId: string;
  api: string;
  tag: string;
  abi: string;
  width: number;
  height: number;
  dpi: number;
  ramGb: number;
  cpuCores: number;
  adbPort?: number;
  createdAt: string;
  running: boolean;
  screenshot?: string;
}

export interface ImageOption {
  id: string;
  label: string;
  api: string;
  tag: string;
  abi: string;
  play: boolean;
  installed: boolean;
  online: boolean;
  size?: number;
}

export interface EnvStatus {
  ready: boolean;
  java: string;
  sdkRoot: string;
  cmdlineTools: boolean;
  emulator: boolean;
  adb: boolean;
}

export interface Settings {
  sdkRoot: string;
  javaHome: string;
  repoBase: string;
}

export interface Progress {
  stage?: string;
  message: string;
  percent: number;
}

export interface NewDeviceInput {
  name: string;
  imageId: string;
  width: number;
  height: number;
  dpi: number;
  ramGb: number;
  cpuCores: number;
}

declare global {
  interface Window {
    cosi: {
      invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
      emit: (channel: string) => void;
      on: (channel: string, handler: (payload: unknown) => void) => () => void;
    };
  }
}
