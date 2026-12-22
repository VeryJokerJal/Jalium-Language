// Included by Graphics. Each invocation completes before the upload heap
// can be reused. Intermediate UAVs never alias the application swapchain.
    ComPtr<ID3D12RootSignature> fxRoot;
    ComPtr<ID3D12PipelineState> fxPipeline;
    ComPtr<ID3D12Resource> args,pixels,readback;
    std::vector<ui::Byte> result;
    void createEffects(){
        ui::PipelineTimer timer;
        D3D12_ROOT_PARAMETER params[3]{};
        params[0].ParameterType=D3D12_ROOT_PARAMETER_TYPE_SRV;
        params[1].ParameterType=D3D12_ROOT_PARAMETER_TYPE_UAV;
        params[2].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
        params[2].Constants.Num32BitValues=1;
        D3D12_ROOT_SIGNATURE_DESC desc{3,params,0,nullptr,D3D12_ROOT_SIGNATURE_FLAG_NONE};
        ComPtr<ID3DBlob> sig;
        check(D3D12SerializeRootSignature(&desc,D3D_ROOT_SIGNATURE_VERSION_1,&sig,nullptr));
        check(device->CreateRootSignature(0,sig->GetBufferPointer(),sig->GetBufferSize(),IID_PPV_ARGS(&fxRoot)));
        auto cs=bytecode(L"materials.dxbc");
        D3D12_COMPUTE_PIPELINE_STATE_DESC p{};
        p.pRootSignature=fxRoot.Get();p.CS={cs.data(),cs.size()};
        check(device->CreateComputePipelineState(&p,IID_PPV_ARGS(&fxPipeline)));
        timer.ready("D3D12");
    }
    void reserve(ComPtr<ID3D12Resource>& store,U length,bool copy){
        if(store&&store->GetDesc().Width>=length&&store->GetDesc().Width<=length*2ull)return;
        D3D12_HEAP_PROPERTIES heap{};
        heap.Type=copy?D3D12_HEAP_TYPE_READBACK:D3D12_HEAP_TYPE_DEFAULT;
        heap.CreationNodeMask=heap.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC d{};
        d.Dimension=D3D12_RESOURCE_DIMENSION_BUFFER;
        d.Width=length;d.Height=d.DepthOrArraySize=d.MipLevels=d.SampleDesc.Count=1;
        d.Layout=D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        if(!copy)d.Flags=D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
        store.Reset();
        check(device->CreateCommittedResource(&heap,D3D12_HEAP_FLAG_NONE,&d,
            copy?D3D12_RESOURCE_STATE_COPY_DEST:D3D12_RESOURCE_STATE_UNORDERED_ACCESS,nullptr,IID_PPV_ARGS(&store)));
    }
    void effects(const ui::ComputePlan& plan,ID3D12Resource* target){
        if(!fxPipeline)createEffects();
        if(!plan.jobs.empty()){
            U size=U(plan.args.size()*4);
            if(!args||args->GetDesc().Width<size)args=resource(size);
            reserve(pixels,plan.storageBytes(),false);
            upload(args.Get(),plan.args.data(),size);
            list->SetPipelineState(fxPipeline.Get());
            list->SetComputeRootSignature(fxRoot.Get());
            list->SetComputeRootShaderResourceView(0,args->GetGPUVirtualAddress());
            list->SetComputeRootUnorderedAccessView(1,pixels->GetGPUVirtualAddress());
            D3D12_RESOURCE_BARRIER fence{};
            fence.Type=D3D12_RESOURCE_BARRIER_TYPE_UAV;
            fence.UAV.pResource=pixels.Get();
            for(auto job:plan.jobs){
                list->SetComputeRoot32BitConstant(2,job,0);
                list->Dispatch((plan.args[job+2]+7)/8,(plan.args[job+3]+7)/8,1);
                list->ResourceBarrier(1,&fence);
            }
        }
        if(!pixels)throw E_FAIL;
        auto b=transition(pixels.Get(),D3D12_RESOURCE_STATE_UNORDERED_ACCESS,D3D12_RESOURCE_STATE_COPY_SOURCE);
        list->ResourceBarrier(1,&b);
        if(target){
            auto swap=transition(target,D3D12_RESOURCE_STATE_PRESENT,D3D12_RESOURCE_STATE_COPY_DEST);
            list->ResourceBarrier(1,&swap);
            D3D12_TEXTURE_COPY_LOCATION dst{},src{};
            dst.pResource=target;dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
            src.pResource=pixels.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
            src.PlacedFootprint.Offset=plan.resultOffset();
            src.PlacedFootprint.Footprint={format,plan.width,plan.height,1,plan.pitch*4};
            list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
            std::swap(swap.Transition.StateBefore,swap.Transition.StateAfter);
            list->ResourceBarrier(1,&swap);
        }else{
            reserve(readback,plan.planeBytes(),true);
            list->CopyBufferRegion(readback.Get(),0,pixels.Get(),plan.resultOffset(),plan.planeBytes());
        }
        std::swap(b.Transition.StateBefore,b.Transition.StateAfter);
        list->ResourceBarrier(1,&b);
        submit();
    }
    const ui::Byte* replay(const ui::ComputePlan& plan){
        check(allocator->Reset());check(list->Reset(allocator.Get(),nullptr));
        effects(plan,nullptr);
        D3D12_RANGE range{0,plan.planeBytes()};
        void* data=nullptr;
        result.resize(plan.planeBytes());
        check(readback->Map(0,&range,&data));
        memcpy(result.data(),data,result.size());
        D3D12_RANGE empty{0,0};
        readback->Unmap(0,&empty);
        return result.data();
    }
