import { describe, it, expect } from 'vitest';
import { ThreeValidator } from '../../../src/core/validators/ThreeValidator.js';

describe('ThreeValidator', () => {
  describe('validate', () => {
    it('should validate valid Three.js with global THREE', () => {
      const code = `
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        const renderer = new THREE.WebGLRenderer();
        renderer.setSize(window.innerWidth, window.innerHeight);
        document.body.appendChild(renderer.domElement);
        
        const geometry = new THREE.BoxGeometry();
        const material = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
        const cube = new THREE.Mesh(geometry, material);
        scene.add(cube);
        
        function animate() {
          requestAnimationFrame(animate);
          cube.rotation.x += 0.01;
          cube.rotation.y += 0.01;
          renderer.render(scene, camera);
        }
        animate();
      `;

      const result = ThreeValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should validate valid Three.js with ES module imports', () => {
      const code = `
        import * as THREE from 'three';
        
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        const renderer = new THREE.WebGLRenderer();
        
        const geometry = new THREE.BoxGeometry();
        const material = new THREE.MeshBasicMaterial({ color: 0xff0000 });
        const cube = new THREE.Mesh(geometry, material);
        scene.add(cube);
      `;

      const result = ThreeValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should validate Three.js with importmap', () => {
      const code = `<!DOCTYPE html>
<html>
<head>
  <script type="importmap">
  {
    "imports": {
      "three": "https://unpkg.com/three@0.160.0/build/three.module.js"
    }
  }
  </script>
</head>
<body>
  <script type="module">
    import * as THREE from 'three';
    const scene = new THREE.Scene();
  </script>
</body>
</html>`;

      const result = ThreeValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should reject code without THREE reference', () => {
      const code = `
        const x = 100;
        const y = 200;
        console.log(x + y);
      `;

      const result = ThreeValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Three.js code must reference THREE object or import from "three"');
    });

    it('should reject empty code', () => {
      const result = ThreeValidator.validate('');
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Code is empty');
    });

    it('should warn about mixing importmap with global THREE', () => {
      const code = `<!DOCTYPE html>
<html>
<head>
  <script type="importmap">
  {
    "imports": {
      "three": "https://unpkg.com/three@0.160.0/build/three.module.js"
    }
  }
  </script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
</head>
<body>
  <script>
    // Using global THREE despite having importmap
    const scene = new THREE.Scene();
  </script>
</body>
</html>`;

      const result = ThreeValidator.validate(code);
      expect(result.errors).toContain('Three.js code mixing importmap with global THREE - use one style consistently');
    });
  });

  describe('validateHTMLWrapped', () => {
    it('should require Three.js CDN for HTML-wrapped code', () => {
      const code = `<!DOCTYPE html>
<html>
<body>
  <script>
    const scene = new THREE.Scene();
  </script>
</body>
</html>`;

      const errors = ThreeValidator.validateHTMLWrapped(code);
      expect(errors).toContain('HTML-wrapped Three.js must include Three.js CDN or importmap');
    });

    it('should accept HTML with three.js CDN', () => {
      const code = `<!DOCTYPE html>
<html>
<head>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
</head>
<body>
  <script>
    const scene = new THREE.Scene();
  </script>
</body>
</html>`;

      const errors = ThreeValidator.validateHTMLWrapped(code);
      expect(errors).toHaveLength(0);
    });

    it('should accept HTML with importmap', () => {
      const code = `<!DOCTYPE html>
<html>
<head>
  <script type="importmap">
  {
    "imports": {
      "three": "https://unpkg.com/three@0.160.0/build/three.module.js"
    }
  }
  </script>
</head>
<body>
  <script type="module">
    import * as THREE from 'three';
  </script>
</body>
</html>`;

      const errors = ThreeValidator.validateHTMLWrapped(code);
      expect(errors).toHaveLength(0);
    });
  });

  describe('detectModuleStyle', () => {
    it('should detect module style for importmap', () => {
      const code = `<script type="importmap">{"imports": {"three": "..."}}</script>`;
      expect(ThreeValidator.detectModuleStyle(code)).toBe('module');
    });

    it('should detect module style for ES imports', () => {
      const code = `import * as THREE from 'three';`;
      expect(ThreeValidator.detectModuleStyle(code)).toBe('module');
    });

    it('should detect global style for global THREE', () => {
      const code = `const scene = new THREE.Scene();`;
      expect(ThreeValidator.detectModuleStyle(code)).toBe('global');
    });

    it('should return unknown when no style detected', () => {
      const code = `const x = 1;`;
      expect(ThreeValidator.detectModuleStyle(code)).toBe('unknown');
    });
  });

  describe('lighting (guaranteed-dark guard)', () => {
    const scene = (extra: string) => [
      'const scene = new THREE.Scene();',
      'const geo = new THREE.BoxGeometry(1, 1, 1);',
      'const mat = new THREE.MeshStandardMaterial({ color: 0x44aa88 });',
      'const mesh = new THREE.Mesh(geo, mat);',
      'scene.add(mesh);',
      extra,
      'renderer.render(scene, camera);',
    ].join('\n');

    it('flags a lit material with no light (renders dark)', () => {
      const result = ThreeValidator.validate(scene(''));
      expect(result.errors.some((e) => e.includes('adds no light'))).toBe(true);
    });

    it('passes a lit material once a light is added with tone mapping', () => {
      const result = ThreeValidator.validate(scene([
        'const renderer = new THREE.WebGLRenderer();',
        'renderer.toneMapping = THREE.ACESFilmicToneMapping;',
        'renderer.toneMappingExposure = 1.0;',
        'scene.add(new THREE.AmbientLight(0xffffff, 0.4));',
      ].join('\n')));
      expect(result.errors.some((e) => e.includes('adds no light'))).toBe(false);
    });

    it('does not flag an unlit MeshBasicMaterial scene with no light', () => {
      const code = [
        'const scene = new THREE.Scene();',
        'const mat = new THREE.MeshBasicMaterial({ color: 0xff0066 });',
        'const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), mat);',
        'scene.add(mesh);',
        'renderer.render(scene, camera);',
      ].join('\n');
      const result = ThreeValidator.validate(code);
      expect(result.errors.some((e) => e.includes('adds no light'))).toBe(false);
    });

    it('does not demand three.js lights on a holospot piece (studio.preset lights holo objects)', () => {
      const code = [
        'import { Holo } from "holospot";',
        'const scene = new THREE.Scene();',
        'const holo = new Holo(renderer, { background: "black" });',
        'const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshStandardMaterial());',
        'holo.apply(mesh, { material: "nebula", sizeMm: 120 });',
        'scene.add(mesh);',
        'renderer.setAnimationLoop(() => holo.render(scene, camera));',
      ].join('\n');
      const result = ThreeValidator.validate(code);
      expect(result.errors.some((e) => e.includes('adds no light'))).toBe(false);
    });

    it('does not flag near-black stand-in materials or a black background on a holospot piece (the kit replaces the material and paints its own background)', () => {
      const code = [
        'import { Holo, shotCamera } from "holospot";',
        'const scene = new THREE.Scene();',
        'scene.background = new THREE.Color(0x000000);',
        'const holo = new Holo(renderer, { background: "black" });',
        'const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshStandardMaterial({ color: 0x0b0b12 }));',
        'const obj = holo.apply(mesh, { material: "nebula", sizeMm: 120 });',
        'scene.add(mesh);',
        'await obj.ready; shotCamera(camera, obj, { aspect: 1 });',
        'renderer.setAnimationLoop(() => holo.render(scene, camera));',
      ].join('\n');
      const result = ThreeValidator.validate(code);
      expect(result.errors.some((e) => e.includes('near-black'))).toBe(false);
      expect(result.errors.some((e) => e.includes('too dark'))).toBe(false);
    });

    it('still flags near-black materials when holospot is imported but never applied', () => {
      const code = [
        'import { Holo } from "holospot";',
        'const scene = new THREE.Scene();',
        'const mesh = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial({ color: 0x0b0b12 }));',
        'scene.add(mesh);',
        'renderer.render(scene, camera);',
      ].join('\n');
      expect(ThreeValidator.validate(code).errors.some((e) => e.includes('near-black'))).toBe(true);
    });

    it('flags very dark literal backgrounds that fail image-proof luminance', () => {
      const result = ThreeValidator.validate([
        'const scene = new THREE.Scene();',
        'scene.background = new THREE.Color(0x0a0a1a);',
        'const renderer = new THREE.WebGLRenderer();',
        'const camera = new THREE.PerspectiveCamera();',
        'const mat = new THREE.MeshBasicMaterial({ color: 0x111111 });',
        'scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));',
        'renderer.render(scene, camera);',
      ].join('\n'));

      expect(result.errors.some((e) => e.includes('background/clear color 0x0a0a1a is too dark'))).toBe(true);
    });

    it('allows a dark ground when a material is at least 0.35 luminance away', () => {
      const result = ThreeValidator.validate([
        'const scene = new THREE.Scene();',
        'scene.background = new THREE.Color(0x0a0a1a);',
        'const renderer = new THREE.WebGLRenderer();',
        'const camera = new THREE.PerspectiveCamera();',
        'const mat = new THREE.MeshBasicMaterial({ color: 0xffcc66 });',
        'scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));',
        'renderer.render(scene, camera);',
      ].join('\n'));

      expect(result.errors.some((e) => e.includes('background/clear color 0x0a0a1a is too dark'))).toBe(false);
    });

    it('allows mid-tone literal backgrounds for image proof', () => {
      const result = ThreeValidator.validate([
        'const scene = new THREE.Scene();',
        'scene.background = new THREE.Color(0x6b8cff);',
        'const renderer = new THREE.WebGLRenderer();',
        'const camera = new THREE.PerspectiveCamera();',
        'const mat = new THREE.MeshBasicMaterial({ color: 0xff8844 });',
        'scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));',
        'renderer.render(scene, camera);',
      ].join('\n'));

      expect(result.errors.some((e) => e.includes('background/clear color'))).toBe(false);
    });

    it('flags near-white literal backgrounds that wash out image proof', () => {
      const result = ThreeValidator.validate([
        'const scene = new THREE.Scene();',
        'scene.background = new THREE.Color(0xdde8f0);',
        'const renderer = new THREE.WebGLRenderer();',
        'const camera = new THREE.PerspectiveCamera();',
        'const mat = new THREE.MeshBasicMaterial({ color: 0xff8844 });',
        'scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));',
        'renderer.render(scene, camera);',
      ].join('\n'));

      expect(result.errors.some((e) => e.includes('background/clear color 0xdde8f0') && e.includes('near-white'))).toBe(true);
    });
  });

  describe('getMinSize', () => {
    it('should return 800 bytes as minimum size', () => {
      expect(ThreeValidator.getMinSize()).toBe(800);
    });
  });

  describe('exposure discipline (W6a blown-white guard)', () => {
    const litScene = (extra: string) => [
      'const scene = new THREE.Scene();',
      'scene.background = new THREE.Color(0x3a4a66);',
      'const mat = new THREE.MeshStandardMaterial({ color: 0xe8a040 });',
      'scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));',
      'const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);',
      'const renderer = new THREE.WebGLRenderer();',
      extra,
      'renderer.render(scene, camera);',
    ].join('\n');

    it('flags lit MeshStandardMaterial with lights but no toneMapping', () => {
      const result = ThreeValidator.validate(litScene('scene.add(new THREE.AmbientLight(0xffffff, 0.4));'));
      expect(result.errors.some((e) => e.includes('toneMapping'))).toBe(true);
    });

    it('flags key light intensity > 3 (campaign overexposure pattern)', () => {
      const result = ThreeValidator.validate(litScene([
        'renderer.toneMapping = THREE.ACESFilmicToneMapping;',
        'renderer.toneMappingExposure = 1.0;',
        'scene.add(new THREE.DirectionalLight(0xfff0e0, 6.0));',
      ].join('\n')));
      expect(result.errors.some((e) => e.includes('overexposed') || e.includes('light intensity'))).toBe(true);
    });

    it('accepts DirectionalLight intensity 3.0 with ACES (canonical three.js sun)', () => {
      // Ceiling is exclusive (> 3): three.js docs use sun intensity 3.0 with ACES.
      const result = ThreeValidator.validate(litScene([
        'renderer.toneMapping = THREE.ACESFilmicToneMapping;',
        'renderer.toneMappingExposure = 1.0;',
        'scene.add(new THREE.DirectionalLight(0xffffff, 3.0));',
      ].join('\n')));
      expect(result.errors.some((e) => e.includes('overexposed') || e.includes('light intensity'))).toBe(false);
      expect(result.valid).toBe(true);
    });

    it('accepts HemisphereLight(sky, ground, 0.5) with lit material (groundColor is not intensity)', () => {
      // HemisphereLight(skyColor, groundColor, intensity) — arg 2 is a hex color.
      // Parsing it as intensity would yield a huge number and false-reject the scene.
      const result = ThreeValidator.validate(litScene([
        'renderer.toneMapping = THREE.ACESFilmicToneMapping;',
        'renderer.toneMappingExposure = 1.0;',
        'scene.add(new THREE.HemisphereLight(0x87ceeb, 0x223344, 0.5));',
      ].join('\n')));
      expect(result.errors.some((e) => e.includes('overexposed') || e.includes('light intensity'))).toBe(false);
      expect(result.valid).toBe(true);
    });

    it('flags Math.PI ambient without toneMapping (campaign pattern)', () => {
      const result = ThreeValidator.validate(litScene('scene.add(new THREE.AmbientLight(0xcce0ff, Math.PI * 0.55));'));
      expect(result.errors.some((e) => e.includes('Math.PI') || e.includes('toneMapping'))).toBe(true);
    });

    it('accepts tone-mapped scene with bounded intensities', () => {
      const result = ThreeValidator.validate(litScene([
        'renderer.toneMapping = THREE.ACESFilmicToneMapping;',
        'renderer.toneMappingExposure = 1.0;',
        'scene.add(new THREE.AmbientLight(0xffffff, 0.4));',
        'scene.add(new THREE.DirectionalLight(0xfff4e0, 1.5));',
      ].join('\n')));
      expect(result.errors.some((e) => e.includes('toneMapping') || e.includes('overexposed') || e.includes('light intensity'))).toBe(false);
      expect(result.valid).toBe(true);
    });

    it('rejects the exact beauty-campaign overexposure shape', () => {
      // Mirrors run1/run2/run3 artifacts: high key + Math.PI ambient, no tone mapping.
      const campaign = [
        'const scene = new THREE.Scene();',
        'scene.background = new THREE.Color(0x2a3447);',
        'const ambient = new THREE.AmbientLight(0xcce0ff, Math.PI * 0.55);',
        'scene.add(ambient);',
        'const keyLight = new THREE.DirectionalLight(0xfff0e0, 6.0);',
        'keyLight.position.set(5, 7, 4);',
        'scene.add(keyLight);',
        'const cubeMat = new THREE.MeshStandardMaterial({ color: 0xe8a040 });',
        'scene.add(new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), cubeMat));',
        'const renderer = new THREE.WebGLRenderer({ antialias: true });',
        'renderer.render(scene, camera);',
      ].join('\n');
      const result = ThreeValidator.validate(campaign);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('toneMapping') || e.includes('overexposed') || e.includes('light intensity'))).toBe(true);
    });
  });

  describe('uniformly dark material colors (audit F11)', () => {
    const scene = (materials: string) => `
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#3a4a66');
      const renderer = new THREE.WebGLRenderer();
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;
      const light = new THREE.AmbientLight(0xffffff, 0.5);
      scene.add(light);
      ${materials}
    `;

    it('flags a scene whose every material color is near-black', () => {
      // The audit's "visible lighting" proof: lights + bright background but a
      // near-black cube — invisible subject despite passing the light checks.
      const code = scene(`const m = new THREE.MeshStandardMaterial({ color: 0x111318 });`);
      const { errors } = ThreeValidator.validate(code);
      expect(errors.some((e) => e.includes('material colors') && e.includes('near-black'))).toBe(true);
    });

    it('passes when at least one material is bright (dark accents are legit)', () => {
      const code = scene(`
        const dark = new THREE.MeshStandardMaterial({ color: 0x101216 });
        const bright = new THREE.MeshStandardMaterial({ color: '#4f9dde' });
      `);
      const { errors } = ThreeValidator.validate(code);
      expect(errors.some((e) => e.includes('near-black'))).toBe(false);
    });

    it('passes when no material color literal exists (defaults are bright)', () => {
      const code = scene(`const m = new THREE.MeshStandardMaterial();`);
      const { errors } = ThreeValidator.validate(code);
      expect(errors.some((e) => e.includes('near-black'))).toBe(false);
    });

    it('catches dark colors set via material.color.set()', () => {
      const code = scene(`
        const m = new THREE.MeshStandardMaterial();
        m.color.set('#0a0a0f');
      `);
      const { errors } = ThreeValidator.validate(code);
      expect(errors.some((e) => e.includes('near-black'))).toBe(true);
    });
  });
});
