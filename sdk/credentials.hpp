// Store a session only in the platform credential service. On headless
// hosts the caller can explicitly pipe an origin-bound session instead.
namespace packages {
enum class Credential { Read, Store, Erase };
[[noreturn]] void vaultError() {
    problem(69,"system credential store unavailable or not logged in, use jal login and jal verify, or pipe a session with --session-stdin");
}
std::string credential(Credential op,const std::string &key,const std::string &token={}) {
    std::string result;
#ifdef _WIN32
    std::wstring target=L"Jalium.Registry/"+std::wstring(key.begin(),key.end());
    if (op==Credential::Read) {
        PCREDENTIALW item=nullptr;
        if (!CredReadW(target.c_str(),CRED_TYPE_GENERIC,0,&item)) vaultError();
        result.assign(reinterpret_cast<const char*>(item->CredentialBlob),item->CredentialBlobSize);
        CredFree(item);
    } else if (op==Credential::Store) {
        CREDENTIALW item{};
        item.Type=CRED_TYPE_GENERIC;
        item.TargetName=target.data();
        item.CredentialBlobSize=DWORD(token.size());
        item.CredentialBlob=reinterpret_cast<LPBYTE>(const_cast<char*>(token.data()));
        item.Persist=CRED_PERSIST_LOCAL_MACHINE;
        if (!CredWriteW(&item,0)) vaultError();
    } else if (!CredDeleteW(target.c_str(),CRED_TYPE_GENERIC,0) && GetLastError()!=ERROR_NOT_FOUND)
        vaultError();
#elif defined(__APPLE__)
    auto query=CFDictionaryCreateMutable(nullptr,0,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
    auto name=CFStringCreateWithCString(nullptr,key.c_str(),kCFStringEncodingASCII);
    CFDictionarySetValue(query,kSecClass,kSecClassGenericPassword);
    CFDictionarySetValue(query,kSecAttrService,CFSTR("Jalium.Registry"));
    CFDictionarySetValue(query,kSecAttrAccount,name);
    CFRelease(name);
    OSStatus status;
    if (op==Credential::Store) {
        auto bytes=CFDataCreate(nullptr,reinterpret_cast<const UInt8*>(token.data()),token.size());
        CFDictionarySetValue(query,kSecValueData,bytes);
        status=SecItemAdd(query,nullptr);
        if (status==errSecDuplicateItem) {
            CFDictionaryRemoveValue(query,kSecValueData);
            auto changes=CFDictionaryCreateMutable(nullptr,0,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
            CFDictionarySetValue(changes,kSecValueData,bytes);
            status=SecItemUpdate(query,changes);
            CFRelease(changes);
        }
        CFRelease(bytes);
    } else if (op==Credential::Read) {
        CFDictionarySetValue(query,kSecReturnData,kCFBooleanTrue);
        CFTypeRef item=nullptr;
        status=SecItemCopyMatching(query,&item);
        if (status==errSecSuccess) {
            auto data=static_cast<CFDataRef>(item);
            result.assign(reinterpret_cast<const char*>(CFDataGetBytePtr(data)),CFDataGetLength(data));
            CFRelease(item);
        }
    } else {
        status=SecItemDelete(query);
        if (status==errSecItemNotFound) status=errSecSuccess;
    }
    CFRelease(query);
    if (status!=errSecSuccess) vaultError();
#else
    // Load libsecret only for interactive sign-in. Distribution builds
    // without a desktop session can still compile and restore anonymously.
    static void *lib=dlopen("libsecret-1.so.0",RTLD_NOW|RTLD_LOCAL);
    if (!lib) vaultError();
    auto symbol=[](const char *name) {
        void *p=dlsym(lib,name);
        if (!p) vaultError();
        return p;
    };
    using Create=void*(*)(const char*,int,...);
    using Free=void(*)(void*);
    using Store=int(*)(void*,const char*,const char*,const char*,void*,void*,...);
    using Clear=int(*)(void*,void*,void*,...);
    using Read=char*(*)(void*,void*,void*,...);
    auto create=reinterpret_cast<Create>(symbol("secret_schema_new"));
    auto release=reinterpret_cast<Free>(symbol("secret_schema_unref"));
    auto destroy=reinterpret_cast<Free>(symbol("secret_password_free"));
    auto read=reinterpret_cast<Read>(symbol("secret_password_lookup_sync"));
    auto save=reinterpret_cast<Store>(symbol("secret_password_store_sync"));
    auto clear=reinterpret_cast<Clear>(symbol("secret_password_clear_sync"));
    std::unique_ptr<void,Free> schema(create("org.jalium.Registry",0,"origin",0,nullptr),release);
    if (!schema) vaultError();
    if (op==Credential::Read) {
        std::unique_ptr<char,Free> value(read(schema.get(),nullptr,nullptr,"origin",key.c_str(),nullptr),destroy);
        if (!value) vaultError();
        result=value.get();
    } else if (op==Credential::Store) {
        if (!save(schema.get(),nullptr,"Jalium registry",token.c_str(),nullptr,nullptr,"origin",key.c_str(),nullptr))
            vaultError();
    } else if (!clear(schema.get(),nullptr,nullptr,"origin",key.c_str(),nullptr)) vaultError();
#endif
    return result;
}
} // namespace packages
