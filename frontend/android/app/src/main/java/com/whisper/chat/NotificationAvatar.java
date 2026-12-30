package com.whisper.chat;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.BitmapShader;
import androidx.core.graphics.drawable.IconCompat;

final class NotificationAvatar {
    private static final String[] IDS = {
        "fox", "cat", "panda", "bear", "owl", "robot",
        "astronaut", "penguin", "alien", "rabbit", "lion", "ghost"
    };
    private static final String[] ROOMS = {"users", "star", "bolt", "heart", "coffee", "music", "compass", "sun", "moon", "briefcase", "book", "smile"};
    private static final android.util.SparseArray<IconCompat> ICONS = new android.util.SparseArray<>();

    static synchronized IconCompat forId(Context context, String avatarId) {
        int index = -1;
        for (int i = 0; i < IDS.length; i++) {
            if (IDS[i].equals(avatarId)) { index = i; break; }
        }
        for (int i = 0; i < ROOMS.length; i++) if (ROOMS[i].equals(avatarId)) index = IDS.length + i;
        if (index < 0) return null;
        if (ICONS.get(index) != null) return ICONS.get(index);
        try {
            int resource = index < IDS.length ? R.drawable.people_avatars : R.drawable.room_avatars;
            int tileIndex = index % IDS.length;
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = 2;
            Bitmap sheet = BitmapFactory.decodeResource(context.getResources(), resource, options);
            if (sheet == null) return null;
            int tileWidth = sheet.getWidth() / 4;
            int tileHeight = sheet.getHeight() / 3;
            Bitmap tile = Bitmap.createBitmap(sheet, (tileIndex % 4) * tileWidth, (tileIndex / 4) * tileHeight, tileWidth, tileHeight);
            sheet.recycle();
            Bitmap output = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
            BitmapShader shader = new BitmapShader(tile, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            Matrix matrix = new Matrix();
            matrix.setScale(128f / tileWidth, 128f / tileHeight);
            shader.setLocalMatrix(matrix);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            paint.setShader(shader);
            new Canvas(output).drawCircle(64f, 64f, 63f, paint);
            tile.recycle();
            IconCompat icon = IconCompat.createWithBitmap(output);
            ICONS.put(index, icon);
            return icon;
        } catch (RuntimeException error) {
            android.util.Log.w("WhisperPush", "Couldn't render sender avatar.");
            return null;
        }
    }

    private NotificationAvatar() {}
}
