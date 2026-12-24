#include <jni.h>
#include <android/native_window_jni.h>
#include <android/log.h>
#include "../native/vulkan.hpp"

struct MobileWindow {
    ui::Scene scene;
    std::string base;
    std::unique_ptr<Vulkan> gpu;
    ANativeWindow* window=nullptr;
    void detach(){
        gpu.reset();
        scene.recording->valid=false;
        if(window)ANativeWindow_release(window);
        window=nullptr;
    }
    ~MobileWindow(){detach();}
    void attach(JNIEnv* env,jobject surface){
        detach();
        if(!surface)return;
        window=ANativeWindow_fromSurface(env,surface);
        if(!window)throw std::runtime_error("Surface unavailable");
        gpu=std::make_unique<Vulkan>();
        gpu->open(VK_KHR_ANDROID_SURFACE_EXTENSION_NAME);
        VkAndroidSurfaceCreateInfoKHR info{VK_STRUCTURE_TYPE_ANDROID_SURFACE_CREATE_INFO_KHR};
        info.window=window;
        check(vkCreateAndroidSurfaceKHR(gpu->instance,&info,nullptr,&gpu->surface));
        gpu->start(scene,base);
        VkPhysicalDeviceProperties prop{};
        vkGetPhysicalDeviceProperties(gpu->adapter,&prop);
        __android_log_print(ANDROID_LOG_INFO,"Jalium","Vulkan %s",prop.deviceName);
    }
};
static void fail(JNIEnv* env,const char* message){
    env->ThrowNew(env->FindClass("java/lang/IllegalStateException"),message);
}
#define JNI(name) extern "C" JNIEXPORT
JNI(create) jlong JNICALL Java_org_jalium_mobile_Main_create(JNIEnv* env,jclass,jstring path,jbyteArray glyphs){
    auto app=std::make_unique<MobileWindow>();
    const char* p=env->GetStringUTFChars(path,nullptr);
    if(!p)return 0;
    app->base=std::string(p)+"/";
    env->ReleaseStringUTFChars(path,p);
#ifdef JALIUM_PACKAGED_SCENE
    if(!app->scene.app.open(app->base+"scene.wasm")){fail(env,"Invalid Jalium scene");return 0;}
#endif
    if(!glyphs||env->GetArrayLength(glyphs)!=ui::atlasBytes){fail(env,"Invalid system glyphs");return 0;}
    app->scene.atlas.resize(ui::atlasBytes);
    env->GetByteArrayRegion(glyphs,0,ui::atlasBytes,reinterpret_cast<jbyte*>(app->scene.atlas.data()));
    if(env->ExceptionCheck())return 0;
    return reinterpret_cast<jlong>(app.release());
}
JNI(destroy) void JNICALL Java_org_jalium_mobile_Main_destroy(JNIEnv*,jclass,jlong ptr){
    delete reinterpret_cast<MobileWindow*>(ptr);
}
JNI(surface) void JNICALL Java_org_jalium_mobile_Main_surface(JNIEnv* env,jclass,jlong ptr,jobject surface){
    auto& app=*reinterpret_cast<MobileWindow*>(ptr);
    try{app.attach(env,surface);}
    catch(const std::exception& error){app.detach();fail(env,error.what());}
    catch(VkResult r){app.detach();fail(env,("Vulkan surface error "+std::to_string(r)).c_str());}
}
// Copy only validated semantic commands to the platform. Pixels stay on Vulkan.
JNI(frame) jint JNICALL Java_org_jalium_mobile_Main_frame(JNIEnv* env,jclass,jlong ptr,jint kind,jint w,jint h,
        jint x,jint y,jint flags,jint pw,jint ph,jbyteArray input,jobject out){
    auto& app=*reinterpret_cast<MobileWindow*>(ptr);
    auto& scene=app.scene;
    try{
        std::string text;
        if(input){
            auto size=env->GetArrayLength(input);
            if(size>4096)return -1;
            text.resize(size);
            env->GetByteArrayRegion(input,0,size,reinterpret_cast<jbyte*>(text.data()));
        }
        if(!scene.update(kind,w,h,x,y,flags,pw,ph,text))return -1;
        if(app.gpu&&kind!=18){
            try{app.gpu->present(scene,pw,ph);}
            catch(VkResult error){
                if(error!=VK_ERROR_OUT_OF_DATE_KHR&&error!=VK_ERROR_SURFACE_LOST_KHR&&error!=VK_ERROR_DEVICE_LOST)throw;
                app.detach();
                return -2;
            }
        }
        auto p=static_cast<unsigned char*>(env->GetDirectBufferAddress(out));
        auto cap=env->GetDirectBufferCapacity(out);
        if(!p||cap<ui::frameLimit)return -1;
        for(auto& c:scene.controls){
            unsigned header[]={c.x,c.y,c.w,c.h,c.id,c.role,c.flags,c.size,c.ink,
                               unsigned(c.name.size()),unsigned(c.value.size())};
            auto n=sizeof header+c.name.size()+c.value.size();
            if(n>size_t(cap))return -1;
            cap-=n;
            memcpy(p,header,sizeof header);p+=sizeof header;
            memcpy(p,c.name.data(),c.name.size());p+=c.name.size();
            memcpy(p,c.value.data(),c.value.size());p+=c.value.size();
        }
        return jint(scene.controls.size())|(scene.animated()?1024:0);
    }catch(VkResult r){__android_log_print(ANDROID_LOG_ERROR,"Jalium","Vulkan error %d",r);}
     catch(const std::exception& e){__android_log_print(ANDROID_LOG_ERROR,"Jalium","%s",e.what());}
    return -1;
}
