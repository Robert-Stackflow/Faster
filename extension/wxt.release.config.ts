import { defineConfig } from 'wxt';
import config from './wxt.config';

export default defineConfig({
  ...config,
  outDir: '.output/release',
  zip: {
    ...config.zip,
    artifactTemplate: '{{name}}-{{version}}-{{browser}}-mv3-unpacked.zip',
  },
});
