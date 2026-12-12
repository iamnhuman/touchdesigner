// Independent CPU projection of the packed cloud at its calibrated viewpoint.
// Reads decoded BT.709 source pixels from stdin. No browser or display needed.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <future>
#include <string>
#include <vector>
#include <zlib.h>
using namespace std;
using Byte=uint8_t;
constexpr int W=720, H=1280, pixels=W*H, frames=1802;
constexpr int width=W/4, height=H/4;
struct Stats {
    int64_t sum=0, sq=0, above=0;
    int peak=0;
};
struct Model {
    vector<Byte> energy;
    vector<uint32_t> particles;
};

Stats compare(Model model, vector<Byte> rgb) {
    vector<float> grain(pixels);
    for (uint32_t p:model.particles) {
        int x=p&1023, y=(p>>10)&2047, k=(p>>21)&7, amplitude=int(p>>24)-128;
        float s=array<float,8>{.27f,.55f,.85f,1.29f,1.2f,1.2f,1.2f,1.2f}[k];
        float t=k<4?s:.47f, angle=(k-4)*.7853981634f;
        float dx=cos(angle),dy=sin(angle);
        for (int j=max(-3,-y);j<=min(3,H-1-y);j++) {
            for (int i=max(-3,-x);i<=min(3,W-1-x);i++) {
                float a=(i*dx+j*dy)/s,b=(j*dx-i*dy)/t;
                float g=exp(-.5f*(a*a+b*b));
                if (g>=.006f) grain[x+i+W*(y+j)]+=g*amplitude;
            }
        }
    }
    Stats result;
    for (int y=0;y<H;y++) for (int x=0;x<W;x++) {
        int left=(x+2)/4-1,top=(y+2)/4-1;
        float a=((x+2)%4+.5f)*.25f, b=((y+2)%4+.5f)*.25f;
        for (int c=0;c<3;c++) {
            float light=grain[y*W+x]+9.f;
            for (int yy=top;yy<=top+1;yy++) for (int xx=left;xx<=left+1;xx++) {
                if (xx<0 || xx>=width || yy<0 || yy>=height) continue;
                light+=(model.energy[(yy*width+xx)*3+c]-9)*(xx==left?1-a:a)*(yy==top?1-b:b);
            }
            int error=abs(clamp(int(nearbyint(light)),0,255)-rgb[(y*W+x)*3+c]);
            result.sum+=error;
            result.sq+=error*error;
            result.above+=error>8;
            result.peak=max(result.peak,error);
        }
    }
    return result;
}
void readBytes(gzFile f,void *dst,int n) {
    if (gzread(f,dst,n)!=n) throw runtime_error("invalid cloud");
}
int main() {
    Stats totals;
    int index=0,worst=0;
    int64_t worstSum=0;
    double samples=3.*pixels*frames;
    deque<future<Stats>> jobs;
    auto finish=[&] {
        auto s=jobs.front().get();jobs.pop_front();
        if (s.sum>worstSum) { worst=index; worstSum=s.sum; }
        totals.sum+=s.sum;totals.sq+=s.sq;totals.above+=s.above;
        totals.peak=max(totals.peak,s.peak);
        ++index;
    };
    for (int batch=0;batch*15<frames;batch++) {
        string path="public/cloud/"+to_string(batch)+".bin.gz";
        auto f=gzopen(path.c_str(),"rb");
        uint32_t header[3];
        readBytes(f,header,12);
        if (header[0]!=0x31534454 || header[1]!=batch*15 || header[2]!=min(15,frames-batch*15)) return 1;
        for (int n=0;n<header[2];n++) {
            vector<Byte> rgb(pixels*3);
            if (fread(rgb.data(),1,rgb.size(),stdin)!=rgb.size()) return 2;
            uint32_t count;
            readBytes(f,&count,4);
            if (count>pixels) return 3;
            Model m{vector<Byte>(width*height*3),vector<uint32_t>(count)};
            readBytes(f,m.energy.data(),m.energy.size());
            readBytes(f,m.particles.data(),count*4);
            jobs.push_back(async(launch::async,compare,std::move(m),std::move(rgb)));
            if (jobs.size()>=8) finish();
        }
        gzclose(f);
    }
    while (!jobs.empty()) finish();
    printf("CPU projection: %d frames, MAE %.5f/255, PSNR %.3f dB, peak %d, >8: %.3f%% of channels, worst frame %d (MAE %.5f)\n",
        index,totals.sum/samples,10*log10(65025*samples/totals.sq),totals.peak,100*totals.above/samples,worst,worstSum/(3.*pixels));
}
