#version 300 es
precision highp float;
in vec2 uv;
uniform highp sampler2D uCloud;
out vec4 colour;
void main() {
    vec4 cloud = texture(uCloud, uv);
    vec3 signal = cloud.rgb / max(cloud.a, .35);
    colour = vec4(clamp(signal + 9./255., 0., 1.), 1.);
}
