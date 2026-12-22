// Included by Vulkan. The same dispatch sequence serves WSI, GTK and --replay.
    Buffer parameters,pixels;
    U argsBytes=0,pixelBytes=0,limit=0;
    std::string resources;
    VkShaderModule cs{};
    VkDescriptorSetLayout fxLayout{};
    VkDescriptorPool fxPool{};
    VkDescriptorSet fxSet{};
    VkPipelineLayout fxBinding{};
    VkPipeline fxPipeline{};
    void createEffects(){
        ui::PipelineTimer timer;
        cs=shader(resources+"materials.spv");
        VkDescriptorSetLayoutBinding slots[2]{};
        for(U i=0;i<2;i++)slots[i]={i,VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,1,VK_SHADER_STAGE_COMPUTE_BIT,nullptr};
        VkDescriptorSetLayoutCreateInfo dl{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO};
        dl.bindingCount=2;dl.pBindings=slots;
        check(vkCreateDescriptorSetLayout(device,&dl,nullptr,&fxLayout));
        VkDescriptorPoolSize size{VK_DESCRIPTOR_TYPE_STORAGE_BUFFER,2};
        VkDescriptorPoolCreateInfo poolInfo{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO};
        poolInfo.maxSets=poolInfo.poolSizeCount=1;poolInfo.pPoolSizes=&size;
        check(vkCreateDescriptorPool(device,&poolInfo,nullptr,&fxPool));
        VkDescriptorSetAllocateInfo ds{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO};
        ds.descriptorPool=fxPool;ds.descriptorSetCount=1;ds.pSetLayouts=&fxLayout;
        check(vkAllocateDescriptorSets(device,&ds,&fxSet));
        VkPushConstantRange pc{VK_SHADER_STAGE_COMPUTE_BIT,0,4};
        VkPipelineLayoutCreateInfo pl{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO};
        pl.setLayoutCount=pl.pushConstantRangeCount=1;pl.pSetLayouts=&fxLayout;pl.pPushConstantRanges=&pc;
        check(vkCreatePipelineLayout(device,&pl,nullptr,&fxBinding));
        VkComputePipelineCreateInfo ci{VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO};
        ci.stage.sType=VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
        ci.stage.module=cs;ci.stage.pName="materials";ci.stage.stage=VK_SHADER_STAGE_COMPUTE_BIT;
        ci.layout=fxBinding;
        check(vkCreateComputePipelines(device,VK_NULL_HANDLE,1,&ci,nullptr,&fxPipeline));
        timer.ready("Vulkan");
    }
    void release(Buffer& b){
        if(b.map)vkUnmapMemory(device,b.memory);
        vkDestroyBuffer(device,b.data,nullptr);vkFreeMemory(device,b.memory,nullptr);b={};
    }
    void reserve(Buffer& b,U& cap,U bytes){
        if(cap>=bytes&&cap<=2ull*bytes)return;
        if(bytes>limit)throw std::runtime_error("material storage exceeds maxStorageBufferRange");
        release(b);cap=0;
        buffer(b,bytes,VK_BUFFER_USAGE_STORAGE_BUFFER_BIT|VK_BUFFER_USAGE_TRANSFER_SRC_BIT);
        cap=bytes;
    }
    void dispatch(const ui::ComputePlan& plan){
        if(plan.jobs.empty()){
            if(!pixels.map)throw std::runtime_error("no retained material surface");
            return;
        }
        if(!fxPipeline)createEffects();
        U size=plan.args.size()*4;
        reserve(parameters,argsBytes,size);
        reserve(pixels,pixelBytes,plan.storageBytes());
        memcpy(parameters.map,plan.args.data(),size);
        VkDescriptorBufferInfo info[2]={{parameters.data,0,size},{pixels.data,0,plan.storageBytes()}};
        VkWriteDescriptorSet writes[2]{};
        for(U i=0;i<2;i++){
            auto& w=writes[i];w.sType=VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
            w.dstSet=fxSet;w.dstBinding=i;w.descriptorCount=1;
            w.descriptorType=VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;w.pBufferInfo=info+i;
        }
        vkUpdateDescriptorSets(device,2,writes,0,nullptr);
        vkCmdBindPipeline(list,VK_PIPELINE_BIND_POINT_COMPUTE,fxPipeline);
        vkCmdBindDescriptorSets(list,VK_PIPELINE_BIND_POINT_COMPUTE,fxBinding,0,1,&fxSet,0,nullptr);
        for(U job:plan.jobs){
            vkCmdPushConstants(list,fxBinding,VK_SHADER_STAGE_COMPUTE_BIT,0,4,&job);
            vkCmdDispatch(list,(plan.args[job+2]+7)/8,(plan.args[job+3]+7)/8,1);
            VkMemoryBarrier b{VK_STRUCTURE_TYPE_MEMORY_BARRIER};
            b.srcAccessMask=VK_ACCESS_SHADER_WRITE_BIT;
            b.dstAccessMask=VK_ACCESS_SHADER_READ_BIT|VK_ACCESS_SHADER_WRITE_BIT|VK_ACCESS_TRANSFER_READ_BIT|VK_ACCESS_HOST_READ_BIT;
            vkCmdPipelineBarrier(list,VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT|VK_PIPELINE_STAGE_TRANSFER_BIT|VK_PIPELINE_STAGE_HOST_BIT,
                0,1,&b,0,nullptr,0,nullptr);
        }
    }
    const ui::Byte* render(const ui::ComputePlan& plan){
        check(vkResetCommandBuffer(list,0));
        VkCommandBufferBeginInfo bi{VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO};
        check(vkBeginCommandBuffer(list,&bi));
        dispatch(plan);
        check(vkEndCommandBuffer(list));
        VkSubmitInfo submit{VK_STRUCTURE_TYPE_SUBMIT_INFO};
        submit.commandBufferCount=1;submit.pCommandBuffers=&list;
        check(vkQueueSubmit(queue,1,&submit,VK_NULL_HANDLE));check(vkQueueWaitIdle(queue));
        return static_cast<const ui::Byte*>(pixels.map)+plan.resultOffset();
    }
    void copyToImage(ui::Scene& scene,U index){
        if(!transfer||scene.width!=size.width||scene.height!=size.height)
            throw std::runtime_error("incompatible material swapchain extent or transfer mode");
        auto& plan=scene.plan;
        if(!plan.build(*scene.recording,scene.atlas.data(),format==VK_FORMAT_B8G8R8A8_UNORM))
            throw std::runtime_error("material tile budget exceeded");
        dispatch(plan);
        VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
        b.srcQueueFamilyIndex=b.dstQueueFamilyIndex=VK_QUEUE_FAMILY_IGNORED;b.image=images[index];
        b.subresourceRange={VK_IMAGE_ASPECT_COLOR_BIT,0,1,0,1};
        b.oldLayout=VK_IMAGE_LAYOUT_UNDEFINED;b.newLayout=VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
        b.dstAccessMask=VK_ACCESS_TRANSFER_WRITE_BIT;
        vkCmdPipelineBarrier(list,VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,VK_PIPELINE_STAGE_TRANSFER_BIT,0,0,nullptr,0,nullptr,1,&b);
        VkBufferImageCopy region{};
        region.bufferOffset=plan.resultOffset();region.bufferRowLength=plan.pitch;
        region.imageSubresource={VK_IMAGE_ASPECT_COLOR_BIT,0,0,1};region.imageExtent={size.width,size.height,1};
        vkCmdCopyBufferToImage(list,pixels.data,b.image,b.newLayout,1,&region);
        b.oldLayout=b.newLayout;b.newLayout=VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
        b.srcAccessMask=VK_ACCESS_TRANSFER_WRITE_BIT;b.dstAccessMask=0;
        vkCmdPipelineBarrier(list,VK_PIPELINE_STAGE_TRANSFER_BIT,VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT,0,0,nullptr,0,nullptr,1,&b);
    }
    void retireEffects(){
        vkDestroyPipeline(device,fxPipeline,nullptr);
        vkDestroyPipelineLayout(device,fxBinding,nullptr);
        vkDestroyShaderModule(device,cs,nullptr);
        vkDestroyDescriptorPool(device,fxPool,nullptr);
        vkDestroyDescriptorSetLayout(device,fxLayout,nullptr);
        release(parameters);release(pixels);
    }
