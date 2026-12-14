import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: "im.mustang.capa",
  appName: "Mustang",
  webDir: "./dist",
  plugins: {
    CapacitorNodeJS: {
      nodeDir: "nodejs",
      androidLibNode: "https://github.com/mustang-im/nodejs-mobile/releases/download/v24.5.0/nodejs-mobile-v24.5.0-android.zip",
      androidArchitectures: ["arm64"],
    },
    SplashScreen: {
      launchAutoHide: true,
    },
    EdgeToEdge: {
      backgroundColor: "#494558", // --appbar-bg, see app.css
    },
    StatusBar: {
      overlaysWebView: false,
    },
  },
}

export default config;
