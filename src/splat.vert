#version 300 es
precision highp float;
precision highp int;

layout(location=0) in vec3 aLight;
layout(location=1) in uint aGrain;
uniform int uLayer;
uniform sampler2D uFlow;
uniform sampler2D uDisplacement;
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

void main() {
    vec2 pos;
    vec3 radiance;
    if (uLayer == 0) {
        // The soft body is a regular lattice of overlapping scattering lobes.
        pos = vec2(gl_VertexID % 180, gl_VertexID / 180) * 4. + 2.;
        radiance = aLight - black;
        profile = -1;
        axis = vec2(1., 0.);
        inverseWidth = vec2(.25);
        gl_PointSize = 8.;
    } else {
        pos = vec2(aGrain & 1023u, (aGrain >> 10u) & 2047u) + .5;
        profile = int((aGrain >> 21u) & 7u);
        float power = float(int(aGrain >> 24u) - 128) / 255.;
        radiance = vec3(power);
        float angle = float(profile - 4) * .7853981634;
        axis = vec2(cos(angle), sin(angle));
        float width = profile == 0 ? .27 : profile == 1 ? .55 :
                      profile == 2 ? .85 : profile == 3 ? 1.29 : 1.2;
        // The narrowest grains are point samples at 1x. Preserve their
        // integrated energy when the finer raster samples between centres.
        if (profile == 0 && uScale * max(uZoom, 1.) > 1.) width = .40;
        inverseWidth = 1. / vec2(width, profile < 4 ? width : .47);
        gl_PointSize = profile == 0 ? 3. : profile == 1 ? 5. : 7.;
    }

    // The reference sets the front projection. Depth is an estimate, based on
    // the curved shell and its local travel, visible when orbiting the cloud.
    vec2 uv = pos / size;
    vec2 flow = (texture(uFlow, uv).rg * 255. - 128.) * .25;
    vec2 q = (pos - mid) / 340.;
    float shell = max(0., 1. - dot(q,q));
    float z = shell * (165. + 42.*sin(5.*q.y + 3.*q.x + .72*uTime)
                      + 25.*cos(6.*q.x - 4.*q.y - .48*uTime))
            + 5. * dot(flow,vec2(.78,.62));
    pos += flow * uPhase;
    if (uReactive > 0.) {
        vec3 delta = texture(uDisplacement, uv).xyz;
        pos += delta.xy;
        z += delta.z;
        float core = max(0., radiance.r - radiance.b);
        radiance *= 1. + uSound.z * .24;
        radiance += core * vec3(.24,.32,.065) * uSound.x;
    }
    // Rotate about the body's centre and project from a finite distance.
    vec3 p = vec3(pos - mid, z - 85.);
    vec2 s = sin(uOrbit), c = cos(uOrbit);
    p.xz = mat2(c.x,-s.x,s.x,c.x) * p.xz;
    p.yz = mat2(c.y,-s.y,s.y,c.y) * p.yz;
    centre = mid + p.xy * ((1450. - (z - 85.)) / (1450. - p.z));
    centre = (centre - .5*size) * max(uZoom,1.) + .5*size + uPan;
    gl_PointSize *= max(1.,uScale) * max(1.,uZoom);
    gl_Position = vec4(centre / size * vec2(2., -2.) + vec2(-1.,1.), 0., 1.);

    // Accumulate signed energy in RGBA16F. Alpha measures the local coverage
    // of the soft body, so changing the point spacing cannot imprint a grid.
    energy = vec4(radiance, profile < 0 ? 1. : 0.);
}
