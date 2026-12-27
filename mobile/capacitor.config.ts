import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.kekeride.app',
  appName: 'Keke Ride',
  webDir: 'dist',
  server: {
    cleartext: false,
    androidScheme: 'https'
  }
};

export default config;