#pragma once
#include "vendor/bearssl/inc/bearssl.h"
// APK v2 and JAR signing share exactly the same RSA key on every SDK host.
// Only the certificate is carried into the result. No key is written to disk.
namespace publishing::android {
string block(string_view bytes) { return le(bytes.size())+string(bytes); }
string der(unsigned tag,const string &data) {
    unsigned n=data.size()<128?0:data.size()<256?1:data.size()<65536?2:3;
    return string(1,char(tag))+(n?le(128+n,1)+be(data.size(),n):le(data.size(),1))+data;
}
string sequence(const string &s){return der(0x30,s);}
struct ASN {
    string_view rest;
    string_view next(unsigned tag,bool body=false) {
        require(rest.size()>=2 && uint8_t(rest[0])==tag,"invalid certificate field");
        auto n=uint8_t(rest[1]);
        unsigned width=(n<128)?0:n-128;
        require(n!=128 && width<=3 && rest.size()>=2+width,"invalid certificate length");
        size_t len=width?0:n;
        for(unsigned i=0;i<width;i++) len=(len<<8)|uint8_t(rest[i+2]);
        size_t header=2+width;
        require(len<=rest.size()-header,"truncated certificate");
        auto item=rest.substr(0,header+len);
        rest.remove_prefix(item.size());
        return body?item.substr(header):item;
    }
};
void eraseBytes(void *p,size_t n) {
    auto *s=static_cast<volatile unsigned char*>(p);
    while (n--) *s++=0;
}
struct Identity {
    br_skey_decoder_context sk{};
    br_x509_decoder_context cert{};
    string certificate,publicKey,issuerAndSerial;
    Identity(const Identity&)=delete;
    ~Identity(){eraseBytes(&sk,sizeof sk);}
    Identity(string_view pem,uint64_t now) {
        require(!pem.empty() && pem.size()<=65536,"Android signing requires --sign FILE.pem (RSA private key and certificate)");
        br_pem_decoder_context dec;
        br_pem_decoder_init(&dec);
        bool seenKey=false,seenCert=false;
        string type;
        auto consume=[&](string_view in){
            while (!in.empty()) {
                size_t n=br_pem_decoder_push(&dec,in.data(),in.size());
                in.remove_prefix(n);
                int event=br_pem_decoder_event(&dec);
                require(event!=BR_PEM_ERROR && (n || event),"invalid signing PEM");
                if (event==BR_PEM_BEGIN_OBJ) {
                    type=br_pem_decoder_name(&dec);
                    if(type=="CERTIFICATE") {
                        require(!seenCert,"select one signing certificate");
                        br_pem_decoder_setdest(&dec,[](void *c,const void *data,size_t len){
                            static_cast<string*>(c)->append(static_cast<const char*>(data),len);
                        },&certificate);
                    } else {
                        require(!seenKey && (type=="RSA PRIVATE KEY" || type=="PRIVATE KEY"),
                                "expected one unencrypted RSA key in a separate PEM file");
                        br_skey_decoder_init(&sk);
                        br_pem_decoder_setdest(&dec,[](void *c,const void *data,size_t len){
                            br_skey_decoder_push(static_cast<br_skey_decoder_context*>(c),data,len);
                        },&sk);
                    }
                }
                if (event==BR_PEM_END_OBJ) {
                    if (type=="CERTIFICATE") seenCert=true;
                    else seenKey=true;
                    type.clear();
                }
            }
        };
        consume(pem); consume("\n");
        eraseBytes(&dec,sizeof dec);
        require(seenKey && seenCert && type.empty() && br_skey_decoder_get_rsa(&sk),"expected RSA key and X.509 certificate in PEM");
        br_x509_decoder_init(&cert,nullptr,nullptr);
        br_x509_decoder_push(&cert,certificate.data(),certificate.size());
        auto *pub=br_x509_decoder_get_pkey(&cert);
        auto bits=br_skey_decoder_get_rsa(&sk)->n_bitlen;
        require(pub && pub->key_type==BR_KEYTYPE_RSA && bits>=2048 && bits<=4096 &&
                pub->key.rsa.nlen==(bits+7)/8,"expected matching 2048–4096 bit RSA signing certificate");
        auto epoch=now+719528ull*86400;
        require(epoch>=cert.notbefore_days*86400ull+cert.notbefore_seconds &&
                epoch<=cert.notafter_days*86400ull+cert.notafter_seconds,"signing certificate is expired or not yet valid");
        ASN full{certificate},signedCert{full.next(0x30,true)},tbs{signedCert.next(0x30,true)};
        require(full.rest.empty(),"unexpected data after certificate");
        if (!tbs.rest.empty() && uint8_t(tbs.rest[0])==0xa0) tbs.next(0xa0);
        auto serial=tbs.next(2);
        tbs.next(0x30);
        issuerAndSerial=sequence(string(tbs.next(0x30))+string(serial));
        tbs.next(0x30); tbs.next(0x30);
        publicKey=string(tbs.next(0x30));
    }
    string sign(string_view data) {
        auto hash=digest(data);
        auto *priv=br_skey_decoder_get_rsa(&sk);
        auto *pub=&br_x509_decoder_get_pkey(&cert)->key.rsa;
        string sig(pub->nlen,0),verified(32,0);
        auto *out=reinterpret_cast<unsigned char*>(sig.data());
        require(br_rsa_i31_pkcs1_sign(BR_HASH_OID_SHA256,reinterpret_cast<const unsigned char*>(hash.data()),32,priv,out)
            && br_rsa_i31_pkcs1_vrfy(out,sig.size(),BR_HASH_OID_SHA256,32,pub,reinterpret_cast<unsigned char*>(verified.data()))
            && verified==hash,"signing key and certificate do not match");
        return sig;
    }
    string cms(string_view sf) {
        const string version("\x02\x01\x01",3);
        const string pkcs("\x2a\x86\x48\x86\xf7\x0d\x01",7);
        const string sha256=sequence(der(6,string("\x60\x86\x48\x01\x65\x03\x04\x02\x01",9))+der(5,""));
        const string rsa=sequence(der(6,pkcs+"\x01\x01")+der(5,""));
        const string signer=sequence(version+issuerAndSerial+sha256+rsa+der(4,sign(sf)));
        auto info=sequence(version+der(0x31,sha256)+sequence(der(6,pkcs+"\x07\x01"))+
                           der(0xa0,certificate)+der(0x31,signer));
        return sequence(der(6,pkcs+"\x07\x02")+der(0xa0,info));
    }
};
string jar(const Files &files,Identity &key) {
    auto hash=[](string_view s){return base64(digest(s))+"\r\n";};
    string mf="Manifest-Version: 1.0\r\n\r\n",entries;
    for (auto &f:files) {
        string name="Name: "+f.name,wrapped;
        while (name.size()>72) {
            wrapped+=name.substr(0,72)+"\r\n"; name=" "+name.substr(72);
        }
        auto prefix=wrapped+name+"\r\nSHA-256-Digest: ";
        auto section=prefix+hash(f.data)+"\r\n";
        mf+=section;
        entries+=prefix+hash(section)+"\r\n";
    }
    auto sf="Signature-Version: 1.0\r\nSHA-256-Digest-Manifest: "+hash(mf)+"\r\n"+entries;
    Files signedFiles{{"META-INF/MANIFEST.MF",mf},{"META-INF/JALIUM.SF",sf},{"META-INF/JALIUM.RSA",key.cms(sf)}};
    signedFiles.insert(signedFiles.end(),files.begin(),files.end());
    return zip(signedFiles);
}
// https://source.android.com/docs/security/features/apksigning/v2
// The EOCD participates in the digest with its *original* CD offset.
string apk(const Files &files,Identity &key) {
    auto bytes=zip(files,true);
    size_t end=bytes.size()-22,cd=get(bytes,end+16);
    string chunks;
    for (auto part:{string_view(bytes).substr(0,cd),string_view(bytes).substr(cd,end-cd),string_view(bytes).substr(end)}) {
        while (!part.empty()) {
            auto chunk=part.substr(0,1<<20);
            chunks+=digest("\xa5"+block(chunk));
            part.remove_prefix(chunk.size());
        }
    }
    auto hash=digest("\x5a"+le(chunks.size()/32)+chunks);
    const auto algorithm=le(0x0103);
    auto data=block(block(algorithm+block(hash)))+block(block(key.certificate))+le(0);
    auto signer=block(data)+block(block(algorithm+block(key.sign(data))))+block(key.publicKey);
    auto pair=le(0x7109871a)+block(block(signer));
    auto length=le(pair.size()+32,8);
    auto signing=length+le(pair.size(),8)+pair+length+"APK Sig Block 42";
    put(bytes,end+16,cd+signing.size());
    bytes.insert(cd,signing);
    return bytes;
}
} // namespace publishing::android
