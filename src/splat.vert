#version 300 es
precision highp float;
precision highp int;

layout(location=0) in vec3 aLight;
layout(location=1) in uint aGrain;
uniform int uLayer;
uniform sampler2D uFlow;
uniform sampler2D uDisplacement;
uniform sampler2D uDensity;
uniform float uReactive;
uniform float uPhase;
uniform vec2 uOrbit;
uniform vec3 uSound;
uniform float uTime;
uniform float uScale;
uniform float uZoom;
uniform vec2 uPan;
flat out vec2 centre;
flat out vec4 energy;
flat out int profile;
flat out vec2 axis;
flat out vec2 inverseWidth;

const vec2 size = vec2(720., 1280.);
const vec2 mid = vec2(360., 620.);
const float black = 9. / 255.;

// Each seed belongs to a particle in material space, independent of camera,
// display pixels or the current frame number.
vec3 random3(uint seed) {
    uvec3 x = seed * uvec3(1597334677u,3812015801u,2798796415u);
    x ^= x >> 16u;
    x *= 0x7feb352du;
    x ^= x >> 15u;
    return vec3(x) * (1. / 4294967296.);
}

// Leave headroom in the brightest channels, especially the ember red.
// Estimate the desired scattering fraction on both sides of the energy split.
vec3 fineFraction(vec3 rgb) {
    float peak = max(rgb.r, max(rgb.g,rgb.b));
    return smoothstep(.021,.12,peak) * (1. - .74*smoothstep(vec3(.64),vec3(.99),rgb));
}

void main() {
    vec2 pos;
    vec3 radiance;
    float depth = 0.;
    bool hd = uScale > 1.5;
    axis = vec2(1., 0.);
    inverseWidth = vec2(.25);
    // Outside clip space until a visible particle is accepted.
    gl_Position = vec4(2.,2.,0.,1.);
    gl_PointSize = 1.;
    if (uLayer == 0 || uLayer == 2) {
        pos = vec2(gl_VertexID % 180, gl_VertexID / 180) * 4. + 2.;
        radiance = aLight - black;
        profile = -1;
        gl_PointSize = hd ? 12. : 8.;
        if (uLayer == 2) {
            // Stratify a thin scattering volume into independent grains.
            // Flow and sound deform their positions before camera projection.
            uint seed = uint(gl_VertexID)*8u + uint(gl_InstanceID) + 1u;
            vec3 r = random3(seed), v = random3(seed ^ 0x9e3779b9u);
            depth = (r.z-.5)*78.;
            pos += (r.xy-.5)*4.;
            vec2 q = pos*.039 + vec2(.016,-.012)*depth;
            vec2 swirl = vec2(sin(q.y-uTime*1.3)+cos(q.x+q.y*.6+uTime),
                              cos(q.x+uTime*1.1)-sin(q.x*.8-q.y-uTime));
            pos += swirl * (1.6 + 2.*v.z + uReactive*uSound.x);
            radiance = max(texture(uDensity,pos/size).rgb-black, vec3(0.));
            float power = max(radiance.r, max(radiance.g, radiance.b));
            if (power < .021) return;
            vec2 flow = (texture(uFlow,pos/size).rg*255.-128.)*.25;
            axis = normalize(flow + swirl*.4 + vec2(.001,.002));
            float along = .31+.20*v.x;
            float across = .19+.095*v.y;
            inverseWidth = 1./vec2(along,across);
            profile = 8;
            gl_PointSize = 3.4;
            radiance *= (.12 + .28*v.z)*fineFraction(radiance);
        } else if (hd) {
            // Redistribute part of the diffuse energy into the fine volume.
            radiance *= 1.-.079*fineFraction(radiance);
        }
    } else {
        pos = vec2(aGrain & 1023u, (aGrain >> 10u) & 2047u) + .5;
        profile = int((aGrain >> 21u) & 7u);
        float power = float(int(aGrain >> 24u) - 128) / 255.;
        radiance = vec3(power);
        float angle = float(profile - 4) * .7853981634;
        axis = vec2(cos(angle), sin(angle));
        float width = profile == 0 ? .27 : profile == 1 ? .55 :
                      profile == 2 ? .85 : profile == 3 ? 1.29 : 1.2;
        if (profile == 0 && uScale * max(uZoom, 1.) > 1.) width = .40;
        float thickness = profile < 4 ? width : .47;
        inverseWidth = 1. / vec2(width, thickness);
        gl_PointSize = profile == 0 ? 3. : profile == 1 ? 5. : 7.;
        if (uLayer == 3) {
            // Split a wide crest along its fitted tangent. The subparticles
            // carry their own depth and a narrow cross-section even at 4x.
            if (power <= 0.) return;
            uint seed = (aGrain & 0x1fffffu)*5u + uint(gl_InstanceID) + 1u;
            vec3 r = random3(seed);
            vec3 v = random3(seed ^ 0xb5297a4du);
            depth = (v.z-.5)*22.;
            float t = ((float(gl_InstanceID)+r.x)*.4 - 1.)*1.8;
            float bend = .26*sin(t*2.+uTime+pos.x*.03);
            pos += axis*(t*width) + vec2(-axis.y,axis.x)*thickness*(r.y*2.-1.+bend);
            float along = .22+.15*v.x;
            float across = .165+.07*v.y;
            profile = 9;
            inverseWidth = 1./vec2(along,across);
            gl_PointSize = 2.7;
            float share = .50 * width * thickness / (5.*along*across);
            radiance = vec3(min(.52, power*share*(.68+.64*r.z)));
        } else if (hd) {
            radiance *= power > 0. ? .50 : .90;
        }
    }

    vec2 uv = pos / size;
    vec2 flow = (texture(uFlow, uv).rg * 255. - 128.) * .25;
    vec2 q = (pos - mid) / 340.;
    float shell = max(0., 1. - dot(q,q));
    float z = shell * (165. + 42.*sin(5.*q.y + 3.*q.x + .72*uTime)
                      + 25.*cos(6.*q.x - 4.*q.y - .48*uTime))
            + 5. * dot(flow,vec2(.78,.62)) + depth;
    pos += flow * uPhase;
    if (uReactive > 0.) {
        vec3 delta = texture(uDisplacement, uv).xyz;
        pos += delta.xy * (1. + depth*.0016);
        z += delta.z;
        float core = max(0., radiance.r - radiance.b);
        radiance *= 1. + uSound.z * .24;
        radiance += core * vec3(.24,.32,.065) * uSound.x;
    }
    vec3 p = vec3(pos - mid, z - 85.);
    vec2 s = sin(uOrbit), c = cos(uOrbit);
    p.xz = mat2(c.x,-s.x,s.x,c.x) * p.xz;
    p.yz = mat2(c.y,-s.y,s.y,c.y) * p.yz;
    centre = mid + p.xy * ((1450. - (z - 85.)) / (1450. - p.z));
    centre = (centre - .5*size) * max(uZoom,1.) + .5*size + uPan;
    gl_PointSize *= max(1.,uScale) * max(1.,uZoom);
    gl_Position = vec4(centre / size * vec2(2., -2.) + vec2(-1.,1.), 0., 1.);
    energy = vec4(radiance, profile < 0 ? 1. : 0.);
}
