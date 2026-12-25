package com.whisper.chat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemFontScale")
public class SystemFontScalePlugin extends Plugin {
    @PluginMethod
    public void getScale(PluginCall call) {
        try {
            float scale = getContext().getResources().getConfiguration().fontScale;
            JSObject result = new JSObject();
            result.put("scale", scale > 0f ? scale : 1f);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Couldn't read the Android font size setting.", error);
        }
    }
}
