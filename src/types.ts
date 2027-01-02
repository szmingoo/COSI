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
  installPinyinIme?: boolean;
  adbPort?: number;
  adbTcpPort?: number;
  guestIp?: string;
  hostIp?: string;
  lanAddress?: string;
  lanPort?: number;
  createdAt: string;
  running: boolean;
  screenshot?: string;
}

export interface ForwardInfo {
  id: string;
  deviceId: string;
  deviceName: string;
  adbSerial: string;
  guestPort: number;
  lanPort: number;
  localPort: number;
  kind: 'adb' | 'service';
  hostIps: string[];
  address: string;
  usage: string;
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
  cmdlineToolsDir: string;
  emulator: boolean;
  emulatorDir: string;
  adb: boolean;
  platformToolsDir: string;
  imagesDir: string;
}

export interface Settings {
  sdkRoot: string;
  javaHome: string;
  cmdlineToolsPath: string;
  emulatorPath: string;
  platformToolsPath: string;
  imagesPath: string;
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
  installPinyinIme?: boolean;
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
