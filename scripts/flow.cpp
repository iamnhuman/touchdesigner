// Forward optical flow from pairs of half-resolution luma planes (stdin).
// A vector at (x, y) addresses the centre of an 8x8 source cell. Displacements
// are in original pixels per frame, positive right/down, stored as 128+4*v.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <future>
#include <memory>
#include <thread>
#include <vector>

constexpr int W = 360, H = 640, frames = 1802, pad = 32, step = 4;
struct Image {
    int w, h, stride;
    std::vector<float> data;
    Image(int w, int h) : w(w), h(h), stride(w+2*pad), data(stride*(h+2*pad)) {}
    float *row(int y) { return data.data()+(y+pad)*stride+pad; }
    const float *row(int y) const { return data.data()+(y+pad)*stride+pad; }
    void extend() {
        for (int y=-pad; y<h+pad; y++) {
            auto dst=row(y);
            if (y<0 || y>=h) std::copy_n(row(std::clamp(y,0,h-1)),w,dst);
            std::fill_n(dst-pad,pad,dst[0]);
            std::fill_n(dst+w,pad,dst[w-1]);
        }
    }
};
struct Pyramid {
    Image layers[3] = {Image(W,H),Image(W/2,H/2),Image(W/4,H/4)};
    Pyramid(const uint8_t *luma) {
        for (int y=0; y<H; y++) std::copy_n(luma+y*W,W,layers[0].row(y));
        for (int i=1; i<3; i++) {
            const auto &src=layers[i-1];
            auto &dst=layers[i];
            for (int y=0; y<dst.h; y++) {
                auto a=src.row(y*2), b=src.row(y*2+1);
                for (int x=0; x<dst.w; x++)
                    dst.row(y)[x]=(a[2*x]+a[2*x+1]+b[2*x]+b[2*x+1])*.25f;
            }
        }
        for (auto &layer : layers) layer.extend();
    }
};

struct Vector {
    float x=0, y=0;
    Vector operator+(Vector b) const { return {x+b.x,y+b.y}; }
    Vector operator-(Vector b) const { return {x-b.x,y-b.y}; }
    Vector operator*(float a) const { return {x*a,y*a}; }
    float norm2() const { return x*x+y*y; }
};
struct Grid {
    int w, h;
    std::vector<Vector> field;
    Grid(int w, int h) : w(w), h(h), field(w*h) {}
    Vector at(int x, int y) const {
        return field[std::clamp(y,0,h-1)*w+std::clamp(x,0,w-1)];
    }
    Vector prediction(int x, int y) const {
        int i=x/2, j=y/2, a=i+(x%2 ? 1 : -1), b=j+(y%2 ? 1 : -1);
        return (at(i,j)*9.f + (at(a,j)+at(i,b))*3.f + at(a,b))*(2.f/16);
    }
};

// Normalised cross-correlation discounts additive light flashes. Keeping a
// small noise floor suppresses chance matches in the nearly black background.
struct Patch {
    float pixels[64], mean=0, variance=0;
    Patch(const float *p, int stride) {
        for (int j=0; j<8; j++,p+=stride)
            for (int i=0; i<8; i++) {
                pixels[j*8+i]=p[i];
                mean+=p[i];
            }
        mean/=64;
        for (float &f : pixels) { f-=mean; variance+=f*f; }
    }
    float score(const float *p, int stride) const {
        float sum=0, sq=0, cross=0;
        for (int j=0; j<8; j++,p+=stride)
            for (int i=0; i<8; i++) {
                float v=p[i]-mean;
                sum+=v;
                sq+=v*v;
                cross+=pixels[j*8+i]*v;
            }
        return (2*cross)/(variance+sq-.99f/64*sum*sum+96);
    }
};

float peak(float left, float centre, float right) {
    float curvature=2*centre-left-right;
    if (curvature<=1e-5f) return 0;
    return std::clamp(.5f*(right-left)/curvature,-.5f,.5f);
}

Grid estimate(const Image &a, const Image &b, const Grid *parent) {
    Grid raw((a.w+step-1)/step,a.h/step);
    const int radius=parent ? 2 : 4;
    for (int y=0; y<raw.h; y++) for (int x=0; x<raw.w; x++) {
        int x0=x*step-2, y0=y*step-2;
        Patch patch(a.row(y0)+x0,a.stride);
        if (patch.mean<10.f && patch.variance<256.f) continue;
        Vector guess=parent ? parent->prediction(x,y) : Vector{};
        Vector &out=raw.field[y*raw.w+x];
        if (patch.variance<64.f) { out=guess; continue; }
        int ix=int(std::nearbyint(guess.x)), iy=int(std::nearbyint(guess.y));
        auto score=[&](int u,int v) {
            Vector diff=Vector{float(u),float(v)}-guess;
            return patch.score(b.row(y0+v)+x0+u,b.stride) -
                (parent ? .024f : .012f)*diff.norm2();
        };
        float best=-2;
        int u=ix, v=iy;
        for (int j=iy-radius; j<=iy+radius; j++)
            for (int i=ix-radius; i<=ix+radius; i++) {
                float cost=score(i,j);
                if (cost>best) { best=cost; u=i; v=j; }
            }
        float du=peak(score(u-1,v),best,score(u+1,v));
        float dv=peak(score(u,v-1),best,score(u,v+1));
        float trust=std::clamp((best-.08f)*1.8f,0.f,1.f);
        out=guess+(Vector{u+du,v+dv}-guess)*trust;
    }
    // Neighbourhood consensus removes mismatches but keeps coherent vortices.
    Grid result(raw.w,raw.h);
    for (int y=0; y<raw.h; y++) for (int x=0; x<raw.w; x++) {
        Vector local=raw.at(x,y), avg{};
        for (int j=y-1; j<=y+1; j++)
            for (int i=x-1; i<=x+1; i++) avg=avg+raw.at(i,j);
        avg=avg*(1.f/9);
        Vector d=local-avg;
        result.field[y*raw.w+x]=avg+d*(.74f/(1.f+d.norm2()*.34f));
    }
    return result;
}

using Bytes=std::array<uint8_t,(W/step)*(H/step)*2>;
Bytes track(std::shared_ptr<Pyramid> a,std::shared_ptr<Pyramid> b) {
    auto large=estimate(a->layers[2],b->layers[2],nullptr);
    auto mid=estimate(a->layers[1],b->layers[1],&large);
    auto fine=estimate(a->layers[0],b->layers[0],&mid);
    Bytes bytes;
    auto pack=[](float v) { return uint8_t(std::clamp(std::nearbyint(128.f+8*v),0.f,255.f)); };
    for (size_t k=0; k<fine.field.size(); k++) {
        bytes[2*k]=pack(fine.field[k].x);
        bytes[2*k+1]=pack(fine.field[k].y);
    }
    return bytes;
}

int main() {
    std::array<uint8_t,W*H> data;
    std::shared_ptr<Pyramid> last;
    std::deque<std::future<Bytes>> jobs;
    auto workers=std::clamp(std::thread::hardware_concurrency(),1u,8u);
    auto emit=[&]() {
        auto bytes=jobs.front().get();
        jobs.pop_front();
        return std::fwrite(bytes.data(),1,bytes.size(),stdout)==bytes.size();
    };
    for (int k=0; k<frames; k++) {
        if (std::fread(data.data(),1,data.size(),stdin)!=data.size()) {
            std::fprintf(stderr,"Missing luma frame %d\n",k);
            return 1;
        }
        auto frame=std::make_shared<Pyramid>(data.data());
        if (last) jobs.push_back(std::async(std::launch::async,track,last,frame));
        if (jobs.size()>=workers && !emit()) return 1;
        last=frame;
        if (k%300==0) std::fprintf(stderr,"Flow %d/%d\n",k,frames);
    }
    if (std::getchar()!=EOF) {
        std::fprintf(stderr,"More than %d frames\n",frames);
        return 1;
    }
    while (!jobs.empty()) if (!emit()) return 1;
    Bytes hold;
    hold.fill(128);
    return std::fwrite(hold.data(),1,hold.size(),stdout)==hold.size() ? 0 : 1;
}
