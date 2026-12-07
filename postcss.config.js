import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';

const backgroundColorFallbacks = {
  postcssPlugin: 'counter-hisab-background-color-fallbacks',
  Declaration(decl) {
    if (decl.prop !== 'background-color') return;
    const color = decl.value.match(
      /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*var\(\s*--tw-bg-opacity\s*,\s*([^)]+)\)\s*\)$/i,
    );
    if (!color) return;
    decl.cloneBefore({
      value: `rgba(${color[1]}, ${color[2]}, ${color[3]}, ${color[4].trim()})`,
    });
  },
};

export default {
  plugins: [tailwindcss(), autoprefixer(), backgroundColorFallbacks],
};
