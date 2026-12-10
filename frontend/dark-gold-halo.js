/* Dark Gold Halo — native WebGL background, no dependencies. */
const global = window;
  'use strict';

  var defaultPoster = new URL('./assets/dark-gold-halo-1080.webp', import.meta.url).href;
  var vertexSource = 'attribute vec2 position; varying vec2 vUv; void main(){vUv=position*.5+.5;gl_Position=vec4(position,0.,1.);}';
  var fragmentSource = `
precision highp float;
varying vec2 vUv;
uniform vec2 resolution;
uniform float time;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
vec3 eclipse(vec2 uv,vec2 p,float t){
 vec2 center=vec2(-.28,.015);vec2 q=p-center;float r=length(q);float a=atan(q.y,q.x);float radius=.335;
 float edge=abs(r-radius);float hotspot=pow(.5+.5*cos(a-.65-t*.13),7.);
 vec3 gold=mix(vec3(.48,.29,.11),vec3(1.,.82,.53),hotspot);
 vec3 c=vec3(.027,.023,.019);
 float outside=smoothstep(radius-.002,radius+.003,r);
 c+=vec3(.19,.11,.045)*exp(-edge*8.)*.25*outside;
 c+=gold*exp(-edge*190.)*(.38+hotspot*1.25);
 c+=vec3(.67,.34,.12)*exp(-edge*42.)*(.08+hotspot*.25)*outside;
 c+=vec3(1.,.83,.58)*exp(-edge*580.)*hotspot*.35;
 float inner=1.-smoothstep(radius-.02,radius-.012,r);
 c=mix(c,vec3(.018,.016,.014)+vec3(.024,.022,.018)*exp(-length(q-vec2(-.1,.19))*6.),inner);
 return c;
}
void main(){
 vec2 uv=vUv;float aspect=resolution.x/resolution.y;
 vec2 p=(uv-.5)*vec2(aspect,1.);
 // Portrait: center the same circular artwork and fit it to the shorter edge.
 if(aspect<1.25){p=p/min(aspect,1.)+vec2(-.28,.015);}
 vec3 color=eclipse(uv,p,time);
 color*=1.-smoothstep(.2,1.5,length(p))*.32;
 color+=(hash(gl_FragCoord.xy)-.5)*.008;
 gl_FragColor=vec4(clamp(color,0.,1.),1.);
}`;

  export function createDarkGoldHalo(container, options) {
    if (!container || typeof container.appendChild !== 'function') {
      throw new TypeError('createDarkGoldHalo requires a DOM container.');
    }
    options = options || {};
    var originalPosition = container.style.position;
    var originalIsolation = container.style.isolation;
    var positioned = getComputedStyle(container).position === 'static';
    var isolated = getComputedStyle(container).isolation !== 'isolate';
    if (positioned) container.style.position = 'relative';
    if (isolated) container.style.isolation = 'isolate';

    var layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none;background:#070605;';
    var ring = document.createElement('div');
    ring.style.cssText = 'position:absolute;border-radius:50%;box-sizing:border-box;padding:1px;background:conic-gradient(from 0deg,#f7dfa8,#a17435 35deg,#392610 110deg,#2b1c0c 210deg,#805a2c 310deg,#f7dfa8);box-shadow:0 0 20px 2px #9b5a1524,0 0 55px 6px #8e531018;';
    var core = document.createElement('div');
    core.style.cssText = 'width:100%;height:100%;border-radius:50%;background:radial-gradient(circle at 35% 25%,#0e0c09,#050404 70%);';
    ring.appendChild(core);
    layer.appendChild(ring);

    var poster = null;
    var posterSource = Object.prototype.hasOwnProperty.call(options, 'fallbackImage')
      ? options.fallbackImage : defaultPoster;
    if (posterSource) {
      poster = document.createElement('img');
      poster.alt = '';
      poster.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;';
      poster.addEventListener('error', function () { poster.remove(); poster = null; }, { once: true });
      poster.src = String(posterSource);
      layer.appendChild(poster);
    }
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
    layer.appendChild(canvas);
    container.insertBefore(layer, container.firstChild);

    var gl = null, program = null, buffer = null, shaders = [], uniforms = null;
    var failed = false, destroyed = false, frame = 0, elapsed = 0;
    var lastTime = null, lastPaint = 0, intersecting = true;
    var requested = options.autoplay !== false, userMotionOverride = false;
    var reduced = global.matchMedia('(prefers-reduced-motion: reduce)');
    var lastState = null;
    var period = Math.PI * 2 / 0.13;

    function isPlaying() {
      return !destroyed && !failed && requested && (!reduced.matches || userMotionOverride);
    }
    function emitState() {
      var current = isPlaying();
      if (current !== lastState) {
        lastState = current;
        container.dispatchEvent(new CustomEvent('darkgoldhalochange', { detail: { playing: current, fallback: failed } }));
      }
    }
    function stopFrame() {
      if (frame) global.cancelAnimationFrame(frame);
      frame = 0; lastTime = null;
    }
    function fallback() {
      failed = true; canvas.style.display = 'none'; stopFrame(); emitState();
    }
    function compile(type, source) {
      var item = gl.createShader(type);
      shaders.push(item); gl.shaderSource(item, source); gl.compileShader(item);
      if (!gl.getShaderParameter(item, gl.COMPILE_STATUS)) throw new Error('Shader compilation failed.');
      return item;
    }
    function fitFallback(width, height) {
      var narrow = width / height < 1.25;
      var diameter = 0.67 * (narrow ? Math.min(width, height) : height);
      var centerX = narrow ? width / 2 : width / 2 - 0.28 * height;
      var centerY = narrow ? height / 2 : 0.485 * height;
      ring.style.width = diameter + 'px'; ring.style.height = diameter + 'px';
      ring.style.left = (centerX - diameter / 2) + 'px';
      ring.style.top = (centerY - diameter / 2) + 'px';
      if (poster) poster.style.display = narrow ? 'none' : 'block';
    }
    function draw() {
      if (destroyed) return;
      var size = container.getBoundingClientRect();
      if (!size.width || !size.height) return;
      fitFallback(size.width, size.height);
      if (failed || !gl || !program) return;
      var ratio = Math.min(global.devicePixelRatio || 1, 1.5, 1920 / size.width, 1080 / size.height);
      var width = Math.max(1, Math.round(size.width * ratio));
      var height = Math.max(1, Math.round(size.height * ratio));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height); gl.useProgram(program);
      gl.uniform2f(uniforms.resolution, width, height);
      gl.uniform1f(uniforms.time, 6.4 + elapsed);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    function shouldRun() { return isPlaying() && intersecting && !document.hidden; }
    function tick(stamp) {
      frame = 0;
      if (!shouldRun()) { lastTime = null; return; }
      if (lastTime !== null) elapsed = (elapsed + Math.min((stamp - lastTime) / 1000, 0.1)) % period;
      lastTime = stamp;
      if (stamp - lastPaint >= 1000 / 30) { draw(); lastPaint = stamp; }
      frame = global.requestAnimationFrame(tick);
    }
    function sync() {
      if (destroyed) return;
      if (shouldRun()) {
        if (!frame) { lastTime = null; lastPaint = 0; frame = global.requestAnimationFrame(tick); }
      } else stopFrame();
      emitState();
    }
    function onReducedMotion() { userMotionOverride = false; sync(); draw(); }
    function onVisibility() { sync(); if (!document.hidden) draw(); }
    function onContextLost(event) { event.preventDefault(); fallback(); }

    try {
      gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
      if (!gl) throw new Error('WebGL unavailable.');
      program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Shader linking failed.');
      gl.useProgram(program);
      buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
      var position = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      uniforms = { resolution: gl.getUniformLocation(program, 'resolution'), time: gl.getUniformLocation(program, 'time') };
    } catch (error) { fallback(); }

    canvas.addEventListener('webglcontextlost', onContextLost);
    document.addEventListener('visibilitychange', onVisibility);
    if (reduced.addEventListener) reduced.addEventListener('change', onReducedMotion);
    else reduced.addListener(onReducedMotion);
    var resizeObserver = global.ResizeObserver ? new ResizeObserver(draw) : null;
    if (resizeObserver) resizeObserver.observe(container);
    else global.addEventListener('resize', draw);
    var intersectionObserver = global.IntersectionObserver ? new IntersectionObserver(function (entries) {
      intersecting = entries[0].isIntersecting; sync();
    }) : null;
    if (intersectionObserver) intersectionObserver.observe(container);
    draw(); sync();

    return {
      play: function () { if (destroyed) return; requested = true; userMotionOverride = true; draw(); sync(); },
      pause: function () { if (destroyed) return; requested = false; sync(); },
      get playing() { return isPlaying(); },
      get fallback() { return failed; },
      destroy: function () {
        if (destroyed) return;
        destroyed = true; stopFrame();
        if (resizeObserver) resizeObserver.disconnect(); else global.removeEventListener('resize', draw);
        if (intersectionObserver) intersectionObserver.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        if (reduced.removeEventListener) reduced.removeEventListener('change', onReducedMotion);
        else reduced.removeListener(onReducedMotion);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        if (gl) {
          shaders.forEach(function (item) { gl.deleteShader(item); });
          if (buffer) gl.deleteBuffer(buffer);
          if (program) gl.deleteProgram(program);
        }
        layer.remove();
        if (positioned && container.style.position === 'relative') container.style.position = originalPosition;
        if (isolated && container.style.isolation === 'isolate') container.style.isolation = originalIsolation;
        emitState();
      }
    };
  };

