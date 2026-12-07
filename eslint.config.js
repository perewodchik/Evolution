import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/sim/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error',
        { object: 'Math', property: 'random', message: 'Use sim RNG (determinism).' },
        { object: 'Date', property: 'now', message: 'No wall-clock time in sim.' },
        { object: 'performance', property: 'now', message: 'No wall-clock time in sim.' },
      ],
    },
  },
);
