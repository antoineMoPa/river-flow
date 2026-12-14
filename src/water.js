import * as THREE from "three";
import { COLUMNS, LENGTH, ROWS, WIDTH, riverProfile, rocks } from "./river.js";

export function createWaterMaterial(velocity, environment, riverbed) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      u_velocity: { value: velocity },
      u_environment: { value: environment },
      u_riverbed: { value: riverbed },
      u_foam: { value: null },
      u_time: { value: 0 },
      u_rocks: { value: rocks.map(({ x, z, rx, rz }) => new THREE.Vector4(x, z, rx, rz)) },
    },
    vertexShader: `
      varying vec2 v_world;
      void main() {
        v_world = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D u_velocity;
      uniform sampler2D u_environment;
      uniform sampler2D u_riverbed;
      uniform sampler2D u_foam;
      uniform float u_time;
      uniform vec4 u_rocks[${rocks.length}];
      varying vec2 v_world;

      float unpackField(vec2 bytes) {
        return (dot(bytes, vec2(65025.0, 255.0)) - 32512.0) * 0.002;
      }

      vec2 currentAt(vec2 p) {
        vec4 field = texture2D(u_velocity, p / vec2(${LENGTH}.0, ${WIDTH}.0) + 0.5);
        return vec2(unpackField(field.rg), unpackField(field.ba));
      }

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
      }

      ${riverProfile}

      vec3 environmentAt(vec3 direction) {
        vec2 uv = vec2(atan(direction.z, direction.x) * 0.159154943 + 0.5,
                       asin(clamp(direction.y, -1.0, 1.0)) * 0.318309886 + 0.5);
        return texture2D(u_environment, uv, 2.4).rgb;
      }

      vec2 waveSlope(vec2 p, float phase) {
        float a = dot(p, vec2(3.1, 6.6)) + 1.1 * sin(p.y * 1.7 + phase);
        float b = dot(p, vec2(8.1, -3.3)) - 0.9 * sin(p.x * 1.8 - phase);
        float c = dot(p, vec2(2.1, 3.2)) + noise(p * 0.77) * 4.4;
        return vec2(0.19, 0.34) * cos(a) * 0.15
             + vec2(0.42, -0.18) * cos(b) * 0.08
             + vec2(0.14, 0.51) * cos(c) * 0.15;
      }

      void main() {
        vec2 p = v_world;
        vec2 current = currentAt(p);
        vec2 cell = vec2(${LENGTH / COLUMNS}, ${WIDTH / ROWS});
        float curl = currentAt(p + vec2(cell.x, 0.0)).y - currentAt(p - vec2(cell.x, 0.0)).y
                   - currentAt(p + vec2(0.0, cell.y)).x + currentAt(p - vec2(0.0, cell.y)).x;
        float edge = riverMargin(p);
        float depth = mix(0.17, 3.25, smoothstep(0.0, riverHalfWidth(p.x) * 0.91, edge));
        depth += (noise(p * 0.83) - 0.5) * 0.22;

        // Two offset flow phases keep the ripples moving without visible resets.
        float phaseA = fract(u_time * 0.57);
        float phaseB = fract(phaseA + 0.5);
        float blend = abs(phaseA * 2.0 - 1.0);
        vec2 a = p - current * phaseA * 3.4;
        vec2 b = p - current * phaseB * 3.4 + 5.31;
        vec2 slope = mix(waveSlope(a, u_time * 1.2), waveSlope(b, u_time * 1.2), blend);
        slope *= 0.64 + 0.36 * min(length(current), 1.3) + 0.85 * smoothstep(0.05, 0.5, abs(curl));
        vec3 normal = vec3(-slope.x, 1.0, -slope.y);
        normal /= length(normal);
        vec3 view = vec3(0.577350269);
        vec3 reflection = reflect(-view, normal);
        float fresnel = 0.026 + 0.974 * pow(1.0 - max(dot(view, normal), 0.0), 5.0);

        vec2 refraction = p + slope * min(depth, 1.2) * 0.61;
        vec3 pebbles = texture2D(u_riverbed, refraction * 0.39).rgb;
        vec3 attenuation = exp(-depth * vec3(2.40, 1.04, 1.25));
        float glints = smoothstep(0.75, 0.98, noise(refraction * 4.2 + slope * 2.8));
        pebbles *= 0.68 + glints * 0.27 * exp(-depth * 0.9);
        vec3 water = pebbles * attenuation + vec3(0.028, 0.103, 0.098) * (1.0 - attenuation);
        vec3 sky = min(environmentAt(reflection), vec3(2.8));
        vec3 color = mix(water, sky * 0.62, min(0.66, fresnel * 1.47));

        vec3 light = vec3(-0.50, 0.74, 0.45);
        float sun = pow(max(dot(reflection, light), 0.0), 142.0);
        color += vec3(0.99, 0.87, 0.68) * sun * (0.24 + 0.34 * fresnel);

        for (int i = 0; i < ${rocks.length}; i++) {
          vec4 rock = u_rocks[i];
          vec2 offset = (p - rock.xy) / rock.zw;
          float shadow = 1.0 - smoothstep(0.64, 1.56, length(offset - vec2(0.39, -0.21)));
          color *= 1.0 - shadow * 0.60;
        }
        vec2 foamUV = p / vec2(${LENGTH}.0, ${WIDTH}.0) + 0.5;
        float density = texture2D(u_foam, foamUV).r;
        vec2 lacePosition = p - current * phaseA * 0.20;
        float lace = (noise(lacePosition * 16.0) - 0.5)
                   + 0.48 * (noise(lacePosition * 33.0) - 0.5)
                   + 0.24 * (noise(lacePosition * 63.0) - 0.5);
        float patches = noise(lacePosition * 3.6 + vec2(lace * 0.27));
        density *= mix(0.55, 1.17, smoothstep(0.20, 0.79, patches));
        float cover = smoothstep(0.040, 0.76, density * (1.0 + lace * 0.92));
        cover *= smoothstep(0.0, 0.08, edge);
        color = mix(color, vec3(0.56, 0.76, 0.76) + lace * 0.15, cover * 0.72);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
