#pragma once
#include "host.hpp"
#ifdef __ANDROID__
#define VK_USE_PLATFORM_ANDROID_KHR
#else
#define VK_USE_PLATFORM_XLIB_KHR
#define VK_USE_PLATFORM_WAYLAND_KHR
#endif
#include <vulkan/vulkan.h>
#include <string>
#include <algorithm>
#include <stdexcept>

using ui::U;
inline void check(VkResult r){if(r!=VK_SUCCESS)throw r;}
struct Vulkan {
    VkInstance instance{};
    VkSurfaceKHR surface{};
    VkPhysicalDevice adapter{};
    VkDevice device{};
    U family=0;
    VkQueue queue{};
    VkFormat format{};
    VkSwapchainKHR swap{};
    VkExtent2D size{};
    VkCommandPool commands{};
    VkCommandBuffer list{};
    VkSemaphore acquire{};
    std::vector<VkSemaphore> finished;
    VkRenderPass pass{};
    VkDescriptorPool pool{};
    VkDescriptorSetLayout layout{};
    VkDescriptorSet set{};
    VkPipelineLayout binding{};
    VkPipeline pipeline{};
    VkShaderModule vs{},ps{};
    bool transfer=false;
    std::vector<VkImage> images;
    std::vector<VkImageView> views;
    std::vector<VkFramebuffer> targets;
    struct Buffer {VkBuffer data{};VkDeviceMemory memory{};void* map=nullptr;};
    Buffer atlas,vertices;
    void open(const char* windowAPI){
        const char* extensions[]={VK_KHR_SURFACE_EXTENSION_NAME,windowAPI};
        VkInstanceCreateInfo info{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};
#ifdef __ANDROID__
        VkApplicationInfo app{VK_STRUCTURE_TYPE_APPLICATION_INFO};
        app.pApplicationName="Jalium";app.pEngineName="Std.UI";app.apiVersion=VK_API_VERSION_1_1;
        info.pApplicationInfo=&app;
#endif
        info.enabledExtensionCount=windowAPI?2:0;info.ppEnabledExtensionNames=extensions;
        check(vkCreateInstance(&info,nullptr,&instance));
    }
    void buffer(Buffer& b,U bytes,VkBufferUsageFlags usage){
        VkBufferCreateInfo info{VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO};
        info.size=bytes;info.usage=usage;
        check(vkCreateBuffer(device,&info,nullptr,&b.data));
        VkMemoryRequirements need;
        vkGetBufferMemoryRequirements(device,b.data,&need);
        VkPhysicalDeviceMemoryProperties props;
        vkGetPhysicalDeviceMemoryProperties(adapter,&props);
        constexpr auto flags=VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT|VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
        U type=0;
        for(;type<props.memoryTypeCount;type++){
            if((need.memoryTypeBits&(1u<<type))&&(props.memoryTypes[type].propertyFlags&flags)==flags)break;
        }
        if(type==props.memoryTypeCount)throw std::runtime_error("host coherent memory unavailable");
        VkMemoryAllocateInfo alloc{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};
        alloc.allocationSize=need.size;alloc.memoryTypeIndex=type;
        check(vkAllocateMemory(device,&alloc,nullptr,&b.memory));
        check(vkBindBufferMemory(device,b.data,b.memory,0));
        check(vkMapMemory(device,b.memory,0,bytes,0,&b.map));
    }
    VkShaderModule shader(std::string path){
        auto* f=fopen(path.c_str(),"rb");
        if(!f)throw std::runtime_error("missing SPIR-V");
        std::vector<U> code(131072);
        auto n=fread(code.data(),1,code.size()*4,f);
        fclose(f);
        if(!n||n%4||n>=code.size()*4)throw std::runtime_error("invalid SPIR-V");
        VkShaderModuleCreateInfo ci{VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO};
        ci.codeSize=n;ci.pCode=code.data();
        VkShaderModule module{};
        check(vkCreateShaderModule(device,&ci,nullptr,&module));
        return module;
    }
#include "vulkan-effects.inl"
    void start(ui::Scene& scene,const std::string& folder){
        resources=folder;
        scene.invalidate();
        U n=0;
        check(vkEnumeratePhysicalDevices(instance,&n,nullptr));
        if(!n)throw std::runtime_error("no Vulkan physical devices");
        std::vector<VkPhysicalDevice> devices(n);
        check(vkEnumeratePhysicalDevices(instance,&n,devices.data()));
        for(auto d:devices){
            vkGetPhysicalDeviceQueueFamilyProperties(d,&n,nullptr);
            std::vector<VkQueueFamilyProperties> props(n);
            vkGetPhysicalDeviceQueueFamilyProperties(d,&n,props.data());
            for(U i=0;i<n;++i){
                VkBool32 supported=1;
                if(surface)check(vkGetPhysicalDeviceSurfaceSupportKHR(d,i,surface,&supported));
                U needed=VK_QUEUE_COMPUTE_BIT|(surface?VK_QUEUE_GRAPHICS_BIT:0);
                if(supported&&(props[i].queueFlags&needed)==needed){adapter=d;family=i;break;}
            }
            if(adapter)break;
        }
        if(!adapter)throw std::runtime_error("no graphics + WSI queue");
        VkPhysicalDeviceProperties properties;
        vkGetPhysicalDeviceProperties(adapter,&properties);
        fprintf(stderr,"Vulkan device=%s\n",properties.deviceName);
        limit=properties.limits.maxStorageBufferRange;
        const char* ext=VK_KHR_SWAPCHAIN_EXTENSION_NAME;
        float priority=1;
        VkDeviceQueueCreateInfo q{VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO};
        q.queueFamilyIndex=family;q.queueCount=1;q.pQueuePriorities=&priority;
        VkDeviceCreateInfo ci{VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO};
        ci.queueCreateInfoCount=1;ci.pQueueCreateInfos=&q;ci.enabledExtensionCount=surface?1:0;ci.ppEnabledExtensionNames=&ext;
        check(vkCreateDevice(adapter,&ci,nullptr,&device));
        vkGetDeviceQueue(device,family,0,&queue);
        if(surface){
        check(vkGetPhysicalDeviceSurfaceFormatsKHR(adapter,surface,&n,nullptr));
        std::vector<VkSurfaceFormatKHR> formats(n);
        check(vkGetPhysicalDeviceSurfaceFormatsKHR(adapter,surface,&n,formats.data()));
        for(auto f:formats)if(f.colorSpace==VK_COLOR_SPACE_SRGB_NONLINEAR_KHR&&
            (f.format==VK_FORMAT_B8G8R8A8_UNORM||f.format==VK_FORMAT_R8G8B8A8_UNORM))format=f.format;
        scene.bgra=format==VK_FORMAT_B8G8R8A8_UNORM;
        if(!format)throw std::runtime_error("surface does not support sRGB bytes on a UNORM target");
        }
        VkCommandPoolCreateInfo cp{VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO};
        cp.queueFamilyIndex=family;cp.flags=VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
        check(vkCreateCommandPool(device,&cp,nullptr,&commands));
        VkCommandBufferAllocateInfo ca{VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO};
        ca.commandPool=commands;ca.commandBufferCount=1;
        check(vkAllocateCommandBuffers(device,&ca,&list));
        if(!surface)return;
        VkSemaphoreCreateInfo sem{VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO};
        check(vkCreateSemaphore(device,&sem,nullptr,&acquire));
        buffer(atlas,512*512,VK_BUFFER_USAGE_STORAGE_BUFFER_BIT);
        memcpy(atlas.map,scene.atlas.data()+2048,512*512);
        buffer(vertices,ui::maxVertexBytes,VK_BUFFER_USAGE_VERTEX_BUFFER_BIT);
        VkDescriptorSetLayoutBinding font{0,VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,1,VK_SHADER_STAGE_FRAGMENT_BIT,nullptr};
        VkDescriptorSetLayoutCreateInfo dl{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO};
        dl.bindingCount=1;dl.pBindings=&font;
        check(vkCreateDescriptorSetLayout(device,&dl,nullptr,&layout));
        VkDescriptorPoolSize poolSize{font.descriptorType,1};
        VkDescriptorPoolCreateInfo dp{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO};
        dp.maxSets=dp.poolSizeCount=1;dp.pPoolSizes=&poolSize;
        check(vkCreateDescriptorPool(device,&dp,nullptr,&pool));
        VkDescriptorSetAllocateInfo ds{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO};
        ds.descriptorPool=pool;ds.descriptorSetCount=1;ds.pSetLayouts=&layout;
        check(vkAllocateDescriptorSets(device,&ds,&set));
        VkDescriptorBufferInfo buf{atlas.data,0,512*512};
        VkWriteDescriptorSet write{VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET};
        write.dstSet=set;write.descriptorCount=1;write.descriptorType=font.descriptorType;write.pBufferInfo=&buf;
        vkUpdateDescriptorSets(device,1,&write,0,nullptr);
        VkPipelineLayoutCreateInfo pl{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO};
        pl.setLayoutCount=1;pl.pSetLayouts=&layout;
        check(vkCreatePipelineLayout(device,&pl,nullptr,&binding));
        vs=shader(folder+"bay.vert.spv");ps=shader(folder+"bay.frag.spv");
        createPipeline();
    }
    void createPipeline(){
        VkAttachmentDescription color{};
        color.format=format;color.samples=VK_SAMPLE_COUNT_1_BIT;color.loadOp=VK_ATTACHMENT_LOAD_OP_CLEAR;
        color.storeOp=VK_ATTACHMENT_STORE_OP_STORE;color.finalLayout=VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
        VkAttachmentReference ref{0,VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL};
        VkSubpassDescription sub{};
        sub.pipelineBindPoint=VK_PIPELINE_BIND_POINT_GRAPHICS;sub.colorAttachmentCount=1;sub.pColorAttachments=&ref;
        VkSubpassDependency dep{VK_SUBPASS_EXTERNAL,0,VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT,
            VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT,0,VK_ACCESS_COLOR_ATTACHMENT_WRITE_BIT,0};
        VkRenderPassCreateInfo rp{VK_STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO};
        rp.attachmentCount=rp.subpassCount=rp.dependencyCount=1;
        rp.pAttachments=&color;rp.pSubpasses=&sub;rp.pDependencies=&dep;
        check(vkCreateRenderPass(device,&rp,nullptr,&pass));
        VkPipelineShaderStageCreateInfo stages[2]{};
        for(U i=0;i<2;i++){
            stages[i].sType=VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
            stages[i].stage=i?VK_SHADER_STAGE_FRAGMENT_BIT:VK_SHADER_STAGE_VERTEX_BIT;
            stages[i].module=i?ps:vs;stages[i].pName="main";
        }
        VkVertexInputBindingDescription vb{0,sizeof(ui::Vertex),VK_VERTEX_INPUT_RATE_VERTEX};
        VkVertexInputAttributeDescription attr[4];
        for(U i=0;i<4;++i)attr[i]={i,0,VK_FORMAT_R32G32B32A32_SFLOAT,i*16};
        VkPipelineVertexInputStateCreateInfo vi{VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO};
        vi.vertexBindingDescriptionCount=1;vi.pVertexBindingDescriptions=&vb;
        vi.vertexAttributeDescriptionCount=4;vi.pVertexAttributeDescriptions=attr;
        VkPipelineInputAssemblyStateCreateInfo ia{VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO};
        ia.topology=VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST;
        VkPipelineViewportStateCreateInfo vp{VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO};
        vp.viewportCount=vp.scissorCount=1;
        VkPipelineRasterizationStateCreateInfo rs{VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO};
        rs.lineWidth=1;
        VkPipelineMultisampleStateCreateInfo ms{VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO};
        ms.rasterizationSamples=VK_SAMPLE_COUNT_1_BIT;
        VkPipelineColorBlendAttachmentState blend{};
        blend.blendEnable=VK_TRUE;blend.colorWriteMask=15;
        blend.srcColorBlendFactor=blend.srcAlphaBlendFactor=VK_BLEND_FACTOR_ONE;
        blend.dstColorBlendFactor=blend.dstAlphaBlendFactor=VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;
        VkPipelineColorBlendStateCreateInfo cb{VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO};
        cb.attachmentCount=1;cb.pAttachments=&blend;
        VkDynamicState states[]={VK_DYNAMIC_STATE_VIEWPORT,VK_DYNAMIC_STATE_SCISSOR};
        VkPipelineDynamicStateCreateInfo dynamic{VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO};
        dynamic.dynamicStateCount=2;dynamic.pDynamicStates=states;
        VkGraphicsPipelineCreateInfo ci{VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO};
        ci.stageCount=2;ci.pStages=stages;ci.pVertexInputState=&vi;ci.pInputAssemblyState=&ia;
        ci.pViewportState=&vp;ci.pRasterizationState=&rs;ci.pMultisampleState=&ms;ci.pColorBlendState=&cb;
        ci.pDynamicState=&dynamic;ci.layout=binding;ci.renderPass=pass;
        check(vkCreateGraphicsPipelines(device,VK_NULL_HANDLE,1,&ci,nullptr,&pipeline));
    }
    void retire(){
        for(auto f:targets)vkDestroyFramebuffer(device,f,nullptr);
        for(auto v:views)vkDestroyImageView(device,v,nullptr);
        for(auto s:finished)vkDestroySemaphore(device,s,nullptr);
        finished.clear();views.clear();targets.clear();
        if(swap)vkDestroySwapchainKHR(device,swap,nullptr);
        swap={};
    }
    bool resize(U w,U h){
        VkSurfaceCapabilitiesKHR caps;
        check(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(adapter,surface,&caps));
        auto transform=caps.currentTransform;
        auto extent=caps.currentExtent;
#ifdef __ANDROID__
        // SurfaceView and the native controls already use the rotated window
        // coordinates. Let the compositor rotate the whole window together.
        if(caps.supportedTransforms&VK_SURFACE_TRANSFORM_IDENTITY_BIT_KHR){
            transform=VK_SURFACE_TRANSFORM_IDENTITY_BIT_KHR;
            extent={w,h};
        }
#endif
        if(extent.width==UINT32_MAX){
            extent.width=std::clamp(w,caps.minImageExtent.width,caps.maxImageExtent.width);
            extent.height=std::clamp(h,caps.minImageExtent.height,caps.maxImageExtent.height);
        }
        if(!extent.width||!extent.height)return false;
        check(vkDeviceWaitIdle(device));
        VkSwapchainCreateInfoKHR ci{VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR};
        ci.surface=surface;ci.minImageCount=caps.minImageCount+1;
        if(caps.maxImageCount)ci.minImageCount=std::min(ci.minImageCount,caps.maxImageCount);
        ci.imageFormat=format;ci.imageColorSpace=VK_COLOR_SPACE_SRGB_NONLINEAR_KHR;ci.imageExtent=extent;
        ci.imageArrayLayers=1;ci.imageUsage=VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT;
        transfer=(caps.supportedUsageFlags&VK_IMAGE_USAGE_TRANSFER_DST_BIT)!=0;
        if(transfer)ci.imageUsage|=VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        ci.preTransform=transform;ci.clipped=VK_TRUE;
        ci.compositeAlpha=VkCompositeAlphaFlagBitsKHR(caps.supportedCompositeAlpha&-caps.supportedCompositeAlpha);
        ci.presentMode=VK_PRESENT_MODE_FIFO_KHR;ci.oldSwapchain=swap;
        VkSwapchainKHR next{};
        check(vkCreateSwapchainKHR(device,&ci,nullptr,&next));
        retire();swap=next;size=extent;
        U n=0;
        check(vkGetSwapchainImagesKHR(device,swap,&n,nullptr));
        images.resize(n);
        check(vkGetSwapchainImagesKHR(device,swap,&n,images.data()));
        views.resize(n);targets.resize(n);finished.resize(n);
        // Present may hold on to the semaphore after submission completes.
        // Reuse it only when its own swapchain image is acquired again.
        VkSemaphoreCreateInfo sem{VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO};
        for(U i=0;i<n;i++){
            check(vkCreateSemaphore(device,&sem,nullptr,&finished[i]));
            VkImageViewCreateInfo iv{VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO};
            iv.image=images[i];iv.viewType=VK_IMAGE_VIEW_TYPE_2D;iv.format=format;
            iv.subresourceRange={VK_IMAGE_ASPECT_COLOR_BIT,0,1,0,1};
            check(vkCreateImageView(device,&iv,nullptr,&views[i]));
            VkFramebufferCreateInfo fb{VK_STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO};
            fb.renderPass=pass;fb.attachmentCount=1;fb.pAttachments=&views[i];
            fb.width=size.width;fb.height=size.height;fb.layers=1;
            check(vkCreateFramebuffer(device,&fb,nullptr,&targets[i]));
        }
        return true;
    }
    void present(ui::Scene& scene,U w,U h){
        for(int attempt=0;attempt<3;attempt++){
            if((!swap||size.width!=w||size.height!=h||attempt)&&!resize(w,h)){scene.invalidate();return;}
            U index;
            auto result=vkAcquireNextImageKHR(device,swap,UINT64_MAX,acquire,VK_NULL_HANDLE,&index);
            if(result==VK_ERROR_OUT_OF_DATE_KHR)continue;
            if(result!=VK_SUBOPTIMAL_KHR)check(result);
            if(!scene.vertices.empty())memcpy(vertices.map,scene.vertices.data(),scene.vertices.size()*sizeof(ui::Vertex));
            check(vkResetCommandBuffer(list,0));
            VkCommandBufferBeginInfo begin{VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO};
            check(vkBeginCommandBuffer(list,&begin));
            if(scene.filtered())copyToImage(scene,index);
            else{
            auto c=scene.background;
            VkClearValue clear{};clear.color={{c.r,c.g,c.b,c.a}};
            VkRenderPassBeginInfo rp{VK_STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO};
            rp.renderPass=pass;rp.framebuffer=targets[index];rp.renderArea.extent=size;
            rp.clearValueCount=1;rp.pClearValues=&clear;
            vkCmdBeginRenderPass(list,&rp,VK_SUBPASS_CONTENTS_INLINE);
            VkViewport vp{0,0,float(size.width),float(size.height),0,1};
            vkCmdSetViewport(list,0,1,&vp);vkCmdSetScissor(list,0,1,&rp.renderArea);
            vkCmdBindPipeline(list,VK_PIPELINE_BIND_POINT_GRAPHICS,pipeline);
            vkCmdBindDescriptorSets(list,VK_PIPELINE_BIND_POINT_GRAPHICS,binding,0,1,&set,0,nullptr);
            VkDeviceSize offset=0;
            vkCmdBindVertexBuffers(list,0,1,&vertices.data,&offset);
            vkCmdDraw(list,U(scene.vertices.size()),1,0,0);
            vkCmdEndRenderPass(list);
            }
            check(vkEndCommandBuffer(list));
            VkPipelineStageFlags stage=scene.filtered()?VK_PIPELINE_STAGE_TRANSFER_BIT:VK_PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT;
            VkSubmitInfo submit{VK_STRUCTURE_TYPE_SUBMIT_INFO};
            submit.waitSemaphoreCount=submit.commandBufferCount=submit.signalSemaphoreCount=1;
            submit.pWaitSemaphores=&acquire;submit.pWaitDstStageMask=&stage;
            submit.pCommandBuffers=&list;submit.pSignalSemaphores=&finished[index];
            check(vkQueueSubmit(queue,1,&submit,VK_NULL_HANDLE));
            VkPresentInfoKHR pi{VK_STRUCTURE_TYPE_PRESENT_INFO_KHR};
            pi.waitSemaphoreCount=pi.swapchainCount=1;pi.pWaitSemaphores=&finished[index];
            pi.pSwapchains=&swap;pi.pImageIndices=&index;
            auto status=vkQueuePresentKHR(queue,&pi);
            // One frame in flight. Wait before overwriting the vertex stream.
            check(vkQueueWaitIdle(queue));
            if(status==VK_ERROR_OUT_OF_DATE_KHR)continue;
            if(status!=VK_SUBOPTIMAL_KHR)check(status);
            if(status==VK_SUBOPTIMAL_KHR||result==VK_SUBOPTIMAL_KHR)size={};
            return;
        }
        throw VK_ERROR_OUT_OF_DATE_KHR;
    }
    ~Vulkan(){
        if(device){
            vkDeviceWaitIdle(device);retire();retireEffects();
            vkDestroyPipeline(device,pipeline,nullptr);
            vkDestroyPipelineLayout(device,binding,nullptr);
            vkDestroyRenderPass(device,pass,nullptr);
            vkDestroyShaderModule(device,vs,nullptr);vkDestroyShaderModule(device,ps,nullptr);
            vkDestroyDescriptorPool(device,pool,nullptr);vkDestroyDescriptorSetLayout(device,layout,nullptr);
            for(auto b:{atlas,vertices}){
                if(b.map)vkUnmapMemory(device,b.memory);
                vkDestroyBuffer(device,b.data,nullptr);vkFreeMemory(device,b.memory,nullptr);
            }
            vkDestroySemaphore(device,acquire,nullptr);
            vkDestroyCommandPool(device,commands,nullptr);vkDestroyDevice(device,nullptr);
        }
        if(surface)vkDestroySurfaceKHR(instance,surface,nullptr);
        if(instance)vkDestroyInstance(instance,nullptr);
    }
};
