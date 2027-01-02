import type { Device, EnvStatus, ForwardInfo, ImageOption, NewDeviceInput, Progress, Settings } from './types';

const invoke = <T>(channel: string, ...args: unknown[]) => window.cosi.invoke(channel, ...args) as Promise<T>;
const on = <T>(channel: string, handler: (payload: T) => void) => window.cosi.on(channel, payload => handler(payload as T));

export const api = {
  ready: () => window.cosi.emit('app:renderer-ready'),
  minimize: () => invoke<void>('app:minimize'),
  close: () => invoke<void>('app:close'),
  envStatus: () => invoke<EnvStatus>('env:status'),
  installDeps: () => invoke<EnvStatus>('env:install'),
  images: () => invoke<ImageOption[]>('images:list'),
  installImage: (imageId: string) => invoke<ImageOption[]>('images:install', imageId),
  uninstallImage: (imageId: string) => invoke<ImageOption[]>('images:uninstall', imageId),
  devices: () => invoke<Device[]>('devices:list'),
  createDevice: (input: NewDeviceInput) => invoke<Device>('devices:create', input),
  updateDevice: (id: string, input: NewDeviceInput) => invoke<Device>('devices:update', id, input),
  startDevice: (id: string) => invoke<{ started: boolean }>('devices:start', id),
  stopDevice: (id: string) => invoke<{ stopped: boolean }>('devices:stop', id),
  deleteDevice: (id: string) => invoke<{ deleted: boolean }>('devices:delete', id),
  inputText: (deviceId: string, text: string) => invoke<{ sent: boolean }>('device:input-text', deviceId, text),
  forwards: () => invoke<ForwardInfo[]>('forwards:list'),
  startForward: (deviceId: string, options?: { guestPort?: number; lanPort?: number }) =>
    invoke<ForwardInfo>('forwards:start', deviceId, options || {}),
  stopForward: (id: string) => invoke<{ stopped: boolean }>('forwards:stop', id),
  lanIps: () => invoke<string[]>('host:lan-ips'),
  version: () => invoke<string>('app:version'),
  arrangeWindows: () => invoke<number>('windows:arrange'),
  settings: () => invoke<Settings>('settings:get'),
  saveSettings: (patch: Partial<Settings>) => invoke<Settings>('settings:save', patch),
  onEnvProgress: (fn: (p: Progress) => void) => on<Progress>('env:progress', fn),
  onEnvStatus: (fn: (s: EnvStatus) => void) => on<EnvStatus>('env:status', fn),
  onEnvError: (fn: (e: { message: string }) => void) => on<{ message: string }>('env:error', fn),
  onImageProgress: (fn: (p: Progress & { imageId: string }) => void) => on<Progress & { imageId: string }>('image:progress', fn),
  onDevicesUpdated: (fn: (d: Device[] | { error: string }) => void) => on<Device[] | { error: string }>('devices:updated', fn),
  onForwardsUpdated: (fn: (f: ForwardInfo[]) => void) => on<ForwardInfo[]>('forwards:updated', fn),
};
