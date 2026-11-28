import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'dist-desktop/**/*',
      'dev-dist/**/*',
      'node_modules/**/*',
      'src/**/*',
      'server.ts',
      'serverOfficialLayers.ts',
      'api/**/*',
      'cloudflare/**/*',
      'desktop-windows/**/*',
      'scripts/**/*',
      '*.ts',
      '*.mjs',
    ],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
