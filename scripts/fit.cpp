// Fit a moving cloud of broad scattering elements and small elliptical grains.
// Input: full-range RGB from ffmpeg. Output: independent 15-frame packets.
// Screen coordinates are in pixels, y down, with centres at n + 0.5.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <future>
#include <string>
#include <thread>
#include <vector>
#include <zlib.h>

namespace {
using Byte = uint8_t;
constexpr int W=720, H=1280, N=W*H, S=4, GW=W/S, GH=H/S;
constexpr int pad=4, stride=W+2*pad, batch=15, frames=1802;
using Color = std::array<float,3>;
struct Grain {
    std::vector<std::pair<int,float>> taps;
    float norm=0;
};
// Profiles are shared with splat.frag. The diagonals capture curling filaments.
std::array<Grain,8> profiles() {
    std::array<Grain,8> kernels;
    for (int k=0;k<8;k++) {
        auto &g=kernels[k];
        float major=std::array<float,8>{.27f,.55f,.85f,1.29f,1.2f,1.2f,1.2f,1.2f}[k];
        float minor=k<4 ? major : .47f;
        float a=(k-4)*.7853981634f;
        for (int y=-3;y<=3;y++) for (int x=-3;x<=3;x++) {
            float u=(x*std::cos(a)+y*std::sin(a))/major;
            float v=(y*std::cos(a)-x*std::sin(a))/minor;
            float weight=std::exp(-.5f*(u*u+v*v));
            if (weight<.006f) continue;
            g.taps.emplace_back(y*stride+x,weight);
            g.norm+=weight*weight;
        }
    }
    return kernels;
}
const auto kernels=profiles();
struct Cloud {
    std::vector<Byte> light;
    std::vector<uint32_t> grains;
    double mse=0, mae=0;
};

Cloud fit(std::vector<Byte> pixels) {
    Cloud out;
    out.light.resize(GW*GH*3);
    std::vector<Color> means(GW*GH);
    for (int y=0;y<H;y++) for (int x=0;x<W;x++) {
        auto &m=means[y/S*GW+x/S];
        for (int k=0;k<3;k++) m[k]+=pixels[3*(y*W+x)+k]*(1.f/(S*S));
    }
    // Compensate for the width of the scattering kernel before sampling.
    for (int y=0;y<GH;y++) for (int x=0;x<GW;x++) {
        int i=y*GW+x;
        for (int k=0;k<3;k++) {
            float c=means[i][k];
            float lap=4*c-means[i-(x>0)][k]-means[i+(x<GW-1)][k]
                -means[i-GW*(y>0)][k]-means[i+GW*(y<GH-1)][k];
            float l=std::nearbyint(c+.145f*lap);
            out.light[3*i+k]=std::clamp(l,0.f,255.f);
        }
    }
    std::vector<float> error(stride*(H+2*pad));
    std::vector<int> buckets[128];
    double chroma=0;
    for (int y=0;y<H;y++) {
        int iy=(y+S/2)/S;
        int t=std::max(0,iy-1)*GW,b=std::min(iy,GH-1)*GW;
        float wy=((y+S/2)%S+.5f)/S;
        for (int x=0;x<W;x++) {
            int ix=(x+S/2)/S;
            int l=std::max(0,ix-1),r=std::min(ix,GW-1);
            float wx=((x+S/2)%S+.5f)/S;
            float sum=0,sq=0;
            for (int k=0;k<3;k++) {
                auto p=out.light.data()+k;
                float upper=p[3*(t+l)]*(1-wx)+p[3*(t+r)]*wx;
                float lower=p[3*(b+l)]*(1-wx)+p[3*(b+r)]*wx;
                float d=pixels[3*(y*W+x)+k]-upper*(1-wy)-lower*wy;
                sum+=d;
                sq+=d*d;
            }
            float a=sum/3;
            chroma+=sq/3-a*a;
            int pos=(y+pad)*stride+x+pad;
            error[pos]=a;
            if (std::abs(a)>5.5f) buckets[std::min(127,int(std::abs(a)))].push_back(pos);
        }
    }
    // Matching pursuit. At each extremum choose the anisotropic Gaussian
    // removing the most remaining energy, then refit the neighbouring points.
    for (int score=127;score>=5;score--) for (int pos:buckets[score]) {
        float *p=&error[pos];
        if (std::abs(*p)<5.5f) continue;
        float best=0, amplitude=0;
        int kernel=0;
        for (int k=0;k<8;k++) {
            float v=0;
            for (auto [offset,w]:kernels[k].taps) v+=p[offset]*w;
            float gain=v*v/kernels[k].norm;
            if (gain>best && v*(*p)>0) {
                best=gain;
                amplitude=v/kernels[k].norm;
                kernel=k;
            }
        }
        int power=std::clamp(int(std::nearbyint(amplitude)),-127,127);
        int x=pos%stride-pad,y=pos/stride-pad;
        out.grains.push_back(uint32_t(x)|(uint32_t(y)<<10)|(uint32_t(kernel)<<21)|(uint32_t(power+128)<<24));
        for (auto [offset,w]:kernels[kernel].taps) p[offset]-=power*w;
    }
    // Spatial ordering improves the vertex fetch pattern and compression.
    std::sort(out.grains.begin(),out.grains.end(),[](uint32_t a,uint32_t b){
        return (a&0x1fffff)<(b&0x1fffff);
    });
    out.mse=chroma;
    for (int y=0;y<H;y++) for (int x=0;x<W;x++) {
        float a=error[(y+pad)*stride+x+pad];
        out.mse+=a*a;
        out.mae+=std::abs(a);
    }
    out.mae/=N;
    out.mse/=N;
    return out;
}
void put(gzFile file,const void *ptr,int size) {
    if (size && gzwrite(file,ptr,size)!=size) throw std::runtime_error("packet write failed");
}
} // namespace

int main(int argc,char** argv) {
    if (argc!=3) return 2;
    int count=std::stoi(argv[2]);
    auto workers=std::clamp(std::thread::hardware_concurrency(),1u,8u);
    std::deque<std::future<Cloud>> jobs;
    int i=0;
    gzFile packet=nullptr;
    double mse=0,mae=0,peak=0;
    size_t total=0;
    auto write=[&](){
        Cloud c=jobs.front().get();
        jobs.pop_front();
        if (i%batch==0) {
            std::string name=std::string(argv[1])+"/"+std::to_string(i/batch)+".bin.gz";
            packet=gzopen(name.c_str(),"wb2");
            if (!packet) throw std::runtime_error("cannot create packet");
            uint32_t header[]={0x31534454,uint32_t(i),uint32_t(std::min(batch,count-i))};
            put(packet,header,sizeof header);
        }
        uint32_t n=c.grains.size();
        put(packet,&n,sizeof n);
        put(packet,c.light.data(),c.light.size());
        put(packet,c.grains.data(),n*4);
        total+=n;
        mse+=c.mse; mae+=c.mae; peak=std::max(peak,c.mse);
        if (i%150==0 || i+1==count)
            std::fprintf(stderr,"Frame %d, %u grains, %.2f dB\n",i,n,10*std::log10(65025/c.mse));
        ++i;
        if ((i%batch==0 || i==count) && gzclose(packet)!=Z_OK) throw std::runtime_error("cannot finish packet");
    };
    for (int j=0;j<count;j++) {
        std::vector<Byte> p(3*N);
        if (std::fread(p.data(),1,p.size(),stdin)!=p.size()) return 1;
        jobs.push_back(std::async(std::launch::async,fit,std::move(p)));
        if (jobs.size()>=workers) write();
    }
    while (!jobs.empty()) write();
    std::fprintf(stderr,"%d frames, %zu grains/frame, mean squared RGB error %.3f, grey MAE %.3f, PSNR %.2f dB, worst %.2f dB\n",count,total/count,mse/count,mae/count,10*std::log10(65025*count/mse),10*std::log10(65025/peak));
}
