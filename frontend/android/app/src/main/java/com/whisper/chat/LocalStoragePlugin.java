package com.whisper.chat;

import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "WhisperLocalStorage")
public class LocalStoragePlugin extends Plugin {
    private WhisperLocalDatabase database;

    @Override
    public void load() {
        database = new WhisperLocalDatabase(getContext().getApplicationContext());
    }

    @PluginMethod
    public void openAccount(PluginCall call) {
        try {
            String generation = database.openAccount(required(call, "account"), required(call, "generation"));
            call.resolve(new JSObject().put("generation", generation));
        } catch (Exception error) {
            call.reject("Could not open Whisper local storage.", error);
        }
    }

    @PluginMethod
    public void apply(PluginCall call) {
        try {
            JSONArray values = database.apply(required(call, "account"), required(call, "generation"),
                call.getArray("reads", new JSArray()), call.getArray("deletes", new JSArray()),
                call.getArray("puts", new JSArray()), call.getObject("compare"));
            call.resolve(new JSObject().put("values", values == null ? new JSONArray() : values).put("applied", values != null));
        } catch (Exception error) {
            call.reject("Could not access Whisper local storage.", error);
        }
    }

    @PluginMethod
    public void purge(PluginCall call) {
        try {
            String account = required(call, "account");
            if (Boolean.TRUE.equals(call.getBoolean("preservePending", false))) database.signOut(account);
            else database.purge(account);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not clear Whisper local storage.", error);
        }
    }

    @PluginMethod
    public void outboxLease(PluginCall call) {
        try {
            boolean acquired = database.outboxLease(required(call, "account"), required(call, "generation"),
                required(call, "owner"), call.getData().getLong("now"), call.getData().getLong("until"));
            call.resolve(new JSObject().put("acquired", acquired));
        } catch (Exception error) {
            call.reject("Could not lock the local outbox.", error);
        }
    }

    @PluginMethod
    public void readSession(PluginCall call) {
        try {
            call.resolve(new JSObject().put("session", SessionTokenStore.loadAppSession(getContext())));
        } catch (Exception error) {
            call.reject("Could not unlock the saved Whisper session.", error);
        }
    }

    @PluginMethod
    public void writeSession(PluginCall call) {
        try {
            SessionTokenStore.saveAppSession(getContext(), call.getString("session", ""));
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not save the Whisper session.", error);
        }
    }

    @Override
    protected void handleOnDestroy() {
        database.close();
        super.handleOnDestroy();
    }

    private static String required(PluginCall call, String name) {
        String value = call.getString(name);
        if (value == null || value.isEmpty()) throw new IllegalArgumentException(name + " is required.");
        return value;
    }
}
