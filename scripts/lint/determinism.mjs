// oxlint JS plugin for rules its built-in set can't express (#497). oxlint has no `no-restricted-syntax`, so the
// `**` ban needs its own rule. Enabled for `src/sim` in .oxlintrc.json.

const MESSAGE =
  'Engines may round `**` differently, and the world must be identical in every engine (ARCHITECTURE.md rule 7). ' +
  'Multiply for small integer powers, or add the function to src/sim/utils/detMath.ts.';

export default {
  meta: { name: 'determinism' },
  rules: {
    'no-exponentiation': {
      meta: { type: 'problem', docs: { description: 'Ban `**` and `**=`: ECMAScript leaves them implementation-approximated.' } },
      create(context) {
        return {
          BinaryExpression(node) {
            if (node.operator === '**') context.report({ node, message: MESSAGE });
          },
          AssignmentExpression(node) {
            if (node.operator === '**=') context.report({ node, message: MESSAGE });
          },
        };
      },
    },
  },
};
