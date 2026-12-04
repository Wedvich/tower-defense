// oxlint JS plugin for rules its built-in set can't express (#497, #525). oxlint has no `no-restricted-syntax`, so the
// `**` ban needs its own rule. The `Math` ban lives here too so the list is written once: an override that replaces
// `no-restricted-properties`' options would have to restate it. Enabled for `src/sim` in .oxlintrc.json.

const EXPONENTIATION_MESSAGE =
  'Engines may round `**` differently, and the world must be identical in every engine (ARCHITECTURE.md rule 7). ' +
  'Multiply for small integer powers, or add the function to src/sim/utils/detMath.ts.';

// ECMAScript lets engines approximate these, so results can differ between engines.
const APPROXIMATED_MATH = new Set([
  'acos', 'acosh', 'asin', 'asinh', 'atan', 'atanh', 'atan2', 'cbrt', 'cos', 'cosh', 'exp',
  'expm1', 'hypot', 'log', 'log1p', 'log10', 'log2', 'pow', 'sin', 'sinh', 'tan', 'tanh',
]);

function mathMessage(name) {
  return (
    `Engines may round Math.${name} differently, and the world must be identical in every engine ` +
    '(ARCHITECTURE.md rule 7). Use src/sim/utils/detMath.ts, or add the function there.'
  );
}

// Wrappers that leave the wrapped value unchanged at runtime, so `(Math as typeof Math).sin` still reaches `Math.sin`.
// Parentheses need no entry: oxlint's AST drops them. A `ChainExpression` never wraps a bare `Math`.
const TRANSPARENT_WRAPPERS = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
]);

function isMath(node) {
  let inner = node;
  while (inner && TRANSPARENT_WRAPPERS.has(inner.type)) inner = inner.expression;
  return inner?.type === 'Identifier' && inner.name === 'Math';
}

/** The property name of `Math.x`, `Math['x']`, ``Math[`x`]`` or `{ x }` in a pattern, or undefined when it isn't static. */
function staticKey(key, computed) {
  if (!computed && key.type === 'Identifier') return key.name;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  if (key.type === 'TemplateLiteral' && key.expressions.length === 0) return key.quasis[0].value.cooked;
  return undefined;
}

export default {
  meta: { name: 'determinism' },
  rules: {
    'no-exponentiation': {
      meta: { type: 'problem', docs: { description: 'Ban `**` and `**=`: ECMAScript leaves them implementation-approximated.' } },
      create(context) {
        return {
          BinaryExpression(node) {
            if (node.operator === '**') context.report({ node, message: EXPONENTIATION_MESSAGE });
          },
          AssignmentExpression(node) {
            if (node.operator === '**=') context.report({ node, message: EXPONENTIATION_MESSAGE });
          },
        };
      },
    },
    'no-approximated-math': {
      meta: { type: 'problem', docs: { description: "Ban `Math`'s implementation-approximated functions." } },
      create(context) {
        const check = (node, name) => {
          if (name !== undefined && APPROXIMATED_MATH.has(name)) context.report({ node, message: mathMessage(name) });
        };
        const checkPattern = (pattern, source) => {
          if (!isMath(source) || pattern.type !== 'ObjectPattern') return;
          for (const prop of pattern.properties) {
            if (prop.type === 'Property') check(prop.key, staticKey(prop.key, prop.computed));
          }
        };
        return {
          MemberExpression(node) {
            if (isMath(node.object)) check(node, staticKey(node.property, node.computed));
          },
          // Destructuring from `Math` dodges the member check: `const { sin } = Math`, `({ sin } = Math)` and a
          // default `({ sin } = Math) => …`.
          VariableDeclarator(node) {
            checkPattern(node.id, node.init);
          },
          AssignmentExpression(node) {
            checkPattern(node.left, node.right);
          },
          AssignmentPattern(node) {
            checkPattern(node.left, node.right);
          },
        };
      },
    },
  },
};
