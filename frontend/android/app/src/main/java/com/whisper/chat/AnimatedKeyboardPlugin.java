package com.whisper.chat;

import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.view.WindowInsetsController;
import androidx.annotation.RequiresApi;
import com.capacitorjs.plugins.keyboard.KeyboardPlugin;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

@RequiresApi(Build.VERSION_CODES.R)
@CapacitorPlugin(name = "Keyboard")
public class AnimatedKeyboardPlugin extends KeyboardPlugin {
    private View decor;

    @Override
    public void load() {
        decor = getActivity().getWindow().getDecorView();
        decor.setWindowInsetsAnimationCallback(new WindowInsetsAnimation.Callback(
            WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            private WindowInsetsAnimation active;
            private int startPadding;
            private int endPadding;

            @Override
            public void onPrepare(WindowInsetsAnimation animation) {
                if ((animation.getTypeMask() & WindowInsets.Type.ime()) == 0) return;
                active = animation;
                startPadding = decor.getPaddingBottom();
            }

            @Override
            public WindowInsetsAnimation.Bounds onStart(WindowInsetsAnimation animation, WindowInsetsAnimation.Bounds bounds) {
                if (animation == active) {
                    // SystemBars has already laid out the final inset. Interpolate that same padding.
                    endPadding = decor.getPaddingBottom();
                    setBottom(startPadding);
                    emitKeyboardEvent("Will");
                }
                return bounds;
            }

            @Override
            public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> animations) {
                if (active != null && animations.contains(active)) {
                    setBottom(startPadding + Math.round((endPadding - startPadding) * active.getInterpolatedFraction()));
                }
                return insets;
            }

            private void setBottom(int bottom) {
                if (decor.getPaddingBottom() != bottom) {
                    decor.setPadding(decor.getPaddingLeft(), decor.getPaddingTop(), decor.getPaddingRight(), bottom);
                }
            }

            @Override
            public void onEnd(WindowInsetsAnimation animation) {
                if (animation != active) return;
                active = null;
                decor.requestApplyInsets();
                emitKeyboardEvent("Did");
            }
        });
    }

    private void emitKeyboardEvent(String phase) {
        WindowInsets insets = decor.getRootWindowInsets();
        if (insets == null) return;
        boolean shown = insets.isVisible(WindowInsets.Type.ime());
        String event = "keyboard" + phase + (shown ? "Show" : "Hide");
        JSObject data = new JSObject();
        if (shown) {
            float density = decor.getResources().getDisplayMetrics().density;
            data.put("keyboardHeight", Math.round(insets.getInsets(WindowInsets.Type.ime()).bottom / density));
        }
        notifyListeners(event, data);
        bridge.triggerWindowJSEvent(event, data.toString());
    }

    @Override
    @PluginMethod
    public void show(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WindowInsetsController controller = decor.getWindowInsetsController();
            if (controller != null) controller.show(WindowInsets.Type.ime());
            call.resolve();
        });
    }

    @Override
    @PluginMethod
    public void hide(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WindowInsetsController controller = decor.getWindowInsetsController();
            if (controller != null) controller.hide(WindowInsets.Type.ime());
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        decor.setWindowInsetsAnimationCallback(null);
    }
}
