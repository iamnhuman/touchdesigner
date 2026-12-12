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
        vec2 hat = max(vec2(0.), 1. - abs(d)*.25);
        weight = hat.x*hat.y;
    } else {
        vec2 v = vec2(dot(d,axis),dot(d,vec2(-axis.y,axis.x))) * inverseWidth;
        weight = exp(-.5 * dot(v,v));
        if (weight < .006) discard;
    }
    light = energy * weight;
}
