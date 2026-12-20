package com.mallinoi.site;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;

final class SiteFileChooser {
    private final SiteWebActivity activity;
    private final ActivityResultLauncher<Intent> picker;
    private ValueCallback<Uri[]> callback;
    private File captureFile;
    private Uri captureUri;

    SiteFileChooser(SiteWebActivity activity) {
        this.activity = activity;
        picker = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), this::complete);
        File[] oldCaptures = new File(activity.getCacheDir(), "site-captures").listFiles();
        if (oldCaptures != null) {
            long oldest = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1);
            for (File file : oldCaptures) {
                if (file.lastModified() < oldest) file.delete();
            }
        }
    }

    boolean show(ValueCallback<Uri[]> requested, FileChooserParams params) {
        cancel();
        callback = requested;
        String[] types = acceptedTypes(params);
        Intent files = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE);
        files.setType(types.length == 1 ? types[0] : "*/*");
        if (types.length > 1) files.putExtra(Intent.EXTRA_MIME_TYPES, types);
        files.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);

        Intent camera = null;
        if (allType(types, "image/")) camera = captureIntent(MediaStore.ACTION_IMAGE_CAPTURE, ".jpg");
        else if (allType(types, "video/")) camera = captureIntent(MediaStore.ACTION_VIDEO_CAPTURE, ".mp4");
        Intent chooser = Intent.createChooser(files, activity.getString(R.string.choose_site_file));
        if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
        try {
            picker.launch(params.isCaptureEnabled() && camera != null ? camera : chooser);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            try {
                picker.launch(chooser);
            } catch (ActivityNotFoundException | SecurityException failed) {
                cancel();
            }
        }
        return true;
    }

    private Intent captureIntent(String action, String extension) {
        Intent camera = new Intent(action);
        if (camera.resolveActivity(activity.getPackageManager()) == null) return null;
        File directory = new File(activity.getCacheDir(), "site-captures");
        if (!directory.isDirectory() && !directory.mkdirs()) return null;
        try {
            captureFile = File.createTempFile("capture-", extension, directory);
            captureUri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".captures", captureFile);
            camera.putExtra(MediaStore.EXTRA_OUTPUT, captureUri);
            camera.setClipData(ClipData.newRawUri("capture", captureUri));
            return camera.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (IOException | IllegalArgumentException failed) {
            discardCapture();
            return null;
        }
    }

    private static String[] acceptedTypes(FileChooserParams params) {
        Set<String> types = new LinkedHashSet<>();
        String[] accepted = params.getAcceptTypes();
        if (accepted == null) return new String[]{"*/*"};
        for (String value : accepted) {
            if (value == null) continue;
            for (String component : value.split(",")) {
                String type = component.trim().toLowerCase(Locale.ROOT);
                if (type.startsWith(".")) type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1));
                if (type != null && type.contains("/")) types.add(type);
            }
        }
        if (types.isEmpty()) return new String[]{"*/*"};
        return types.toArray(new String[0]);
    }

    private static boolean allType(String[] types, String prefix) {
        for (String type : types) if (!type.startsWith(prefix)) return false;
        return true;
    }

    private void complete(ActivityResult result) {
        if (callback == null) {
            discardCapture();
            return;
        }
        ArrayList<Uri> selected = new ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK) {
            Intent data = result.getData();
            if (data != null && data.getClipData() != null) {
                ClipData clips = data.getClipData();
                for (int index = 0; index < clips.getItemCount(); index++) {
                    addContentUri(selected, clips.getItemAt(index).getUri());
                }
            } else if (data != null) {
                addContentUri(selected, data.getData());
            }
            if (captureFile != null && captureFile.length() > 0 && captureUri != null) {
                selected.clear();
                addContentUri(selected, captureUri);
            }
        }
        boolean usesCapture = captureUri != null && selected.contains(captureUri);
        if (usesCapture) {
            // End the camera's access, retaining the file for the WebView's upload.
            activity.revokeUriPermission(captureUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            captureFile = null;
            captureUri = null;
        } else {
            discardCapture();
        }
        ValueCallback<Uri[]> resultCallback = callback;
        callback = null;
        resultCallback.onReceiveValue(selected.isEmpty() ? null : selected.toArray(new Uri[0]));
    }

    private static void addContentUri(ArrayList<Uri> selected, Uri uri) {
        if (uri != null && "content".equals(uri.getScheme()) && !selected.contains(uri)) selected.add(uri);
    }

    void cancel() {
        if (callback != null) {
            ValueCallback<Uri[]> previous = callback;
            callback = null;
            previous.onReceiveValue(null);
        }
        discardCapture();
    }

    private void discardCapture() {
        if (captureUri != null) activity.revokeUriPermission(captureUri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (captureFile != null) captureFile.delete();
        captureFile = null;
        captureUri = null;
    }
}
