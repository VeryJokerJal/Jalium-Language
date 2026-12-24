#pragma once
#include "application.hpp"
namespace publishing {
Files web(const App &app,const string &scene,const string &format) {
    bool pwa=format=="pwa",embedded=format=="html" || format=="portable";
    require(embedded || format=="site" || pwa,"Web formats: html, site, pwa");
    require(scene.substr(0,8)=="\0asm\1\0\0\0"sv,"invalid Web scene");
    auto raster=app.software(app.materials?"software.wasm":"software-basic.wasm");
    auto page=app.software("index.html"),script=app.software("bay.mjs");
    replaceOne(page,"<title>Jalium 光景 · 海湾</title>","<title>"+xml(app.display)+"</title>\n"
        "<meta name=\"application-version\" content=\""+app.version+"\">");
    replaceOne(script,"import {createControls} from \"./controls.mjs\"",app.software("controls.mjs"));
    replaceOne(script,"import {createRenderer} from \"./runtime.mjs\"",app.software("runtime.mjs"));
    replaceOne(script,"import {createSystem} from \"../../web/system.mjs\"",app.software("system.mjs"));
    string loader="import {load} from \"./assets.mjs\"";
    if (embedded) {
        replaceOne(script,loader,"const assets={\"./scene.wasm\":\""+base64(scene)+
            "\",\"./software.wasm\":\""+base64(raster)+"\"}\n"
            "const load=path=>Uint8Array.from(atob(assets[path]),c=>c.charCodeAt(0)).buffer");
        require(script.find("import ")==script.npos && script.find("fetch(")==script.npos &&
                script.find("</script")==script.npos,"unexpected external Web dependency");
        replaceOne(page,"src=\"./bay.mjs\">",">\n"+script+"\n");
        replaceOne(page,"<style>","<link rel=\"icon\" href=\"data:image/png;base64,"+base64(app.icon)+"\">\n"
            "<template id=\"licenses\">"+xml(app.license)+"</template>\n<style>");
        Files out{{"index.html",std::move(page)}};
        if (format=="portable") out.push_back({"scene.wasm",scene});
        return out;
    }
    replaceOne(script,loader,app.software("assets.mjs"));
    string links="<link rel=\"icon\" href=\"./icon.png\">\n<link rel=\"license\" href=\"./LICENSES.txt\">\n";
    Files files{{"scene.wasm",scene},{"software.wasm",std::move(raster)},{"icon.png",app.icon},{"LICENSES.txt",app.license}};
    if (pwa) {
        links+="<link rel=\"manifest\" href=\"./app.webmanifest\">\n<meta name=\"theme-color\" content=\"#172450\">\n";
        script+="\nif ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js',"
                "{scope:'./',updateViaCache:'none'}).catch(error=>console.warn('离线缓存不可用',error))\n";
        files.push_back({"icon-192.png",app.scaled(192)});
        // A relative manifest id is resolved against the origin. Let the
        // browser derive identity from start_url in each deployment directory.
        files.push_back({"app.webmanifest","{\"name\":\""+app.display+"\",\"short_name\":\""+app.name+
            "\",\"lang\":\"zh-CN\",\"start_url\":\"./\",\"scope\":\"./\",\"display\":\"standalone\","
            "\"background_color\":\"#172450\",\"theme_color\":\"#172450\",\"icons\":["
            "{\"src\":\"./icon-192.png\",\"sizes\":\"192x192\",\"type\":\"image/png\"},"
            "{\"src\":\"./icon.png\",\"sizes\":\"512x512\",\"type\":\"image/png\"}]}\n"});
    }
    replaceOne(page,"<style>",links+"<style>");
    files.push_back({"index.html",std::move(page)});
    files.push_back({"bay.mjs",std::move(script)});
    if (pwa) {
        string table="{\n";
        for (auto &f:files) table+="  \""+f.name+"\":\""+hex(digest(f.data))+"\",\n";
        table+="}";
        string worker=app.software("service-worker.js");
        string id=hex(digest(table+worker));
        files.push_back({"sw.js","const revision=\""+id+"\"\nconst integrity="+table+"\n"+worker});
    }
    return files;
}
} // namespace publishing
