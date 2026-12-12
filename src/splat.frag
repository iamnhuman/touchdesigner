#version 300 es
precision highp float;
precision highp int;
flat in vec2 centre;
flat in vec4 energy;
flat in int profile;
flat in vec2 axis;
flat in vec2 inverseWidth;
uniform float uScale;
uniform float uZoom;
out vec4 light;

void main() {
    vec2 pixel = gl_FragCoord.xy / max(1.,uScale);
    vec2 d = (vec2(pixel.x, 1280.-pixel.y) - centre) / max(1.,uZoom);
    float weight;
    if (profile < 0) {
        vec2 p = abs(d)*.25;
        vec2 hat = max(vec2(0.), 1. - p);
        if (uScale > 1.5) {
            // A continuously differentiable quadratic footprint softens the
            // boundaries between adjacent cells without blurring fine grains.
            vec2 tail = max(vec2(0.),1.5-p);
            hat = mix(.75-p*p,.5*tail*tail,step(vec2(.5),p));
        }
        weight = hat.x*hat.y;
    } else {
        vec2 v = vec2(dot(d,axis),dot(d,vec2(-axis.y,axis.x))) * inverseWidth;
        weight = exp(-.5 * dot(v,v));
        if (weight < .006) discard;
    }
    light = energy * weight;
}
