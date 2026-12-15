package dev.pikka.mobile;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

public class MainActivity extends Activity {
    private volatile String server;
    private String pending;
    private WebView web;
    private ValueCallback<Uri[]> picker;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        server = getPreferences(0).getString("server", "");
        web = new WebView(this);
        setContentView(web);
        web.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(0,insets.getSystemWindowInsetTop(),0,insets.getSystemWindowInsetBottom());
            return insets;
        });
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString()+" PikkaAndroid/0.5");
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            // The installed shell only handles navigation and static assets.
            // Login, WebSocket traffic and transfers stay on the chosen HTTPS origin.
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req){
                Uri url=req.getUrl();
                if(!"GET".equals(req.getMethod()) || !url.toString().startsWith(server+"/"))return null;
                String path=url.getEncodedPath();
                String type;
                if(req.isForMainFrame() && "/".equals(path)){
                    path="/mesh/index.html";
                    type="text/html";
                }else if(path!=null && path.startsWith("/_next/static/") && !path.contains("..")
                        && path.matches("/[a-zA-Z0-9_./~-]+")){
                    if(path.endsWith(".js"))type="application/javascript";
                    else if(path.endsWith(".css"))type="text/css";
                    else if(path.endsWith(".woff2"))type="font/woff2";
                    else if(path.endsWith(".woff"))type="font/woff";
                    else return null;
                }else return null;
                try{
                    return new WebResourceResponse(type,type.startsWith("font/")?null:"UTF-8",
                        getAssets().open(path.substring(1).replaceFirst("^_next/","next/")));
                }catch(IOException missing){return null;}
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                Uri uri=req.getUrl();
                if(req.isForMainFrame() && req.hasGesture() && "https".equals(uri.getScheme()) && "github.com".equals(uri.getHost()) && uri.getPath().matches("/[A-Za-z0-9-]+/[a-z0-9-]+(/commit/[a-f0-9]{40})?")){
                    try{ startActivity(new Intent(Intent.ACTION_VIEW,uri)); }catch(ActivityNotFoundException ignored){toast("Open GitHub in your browser");}
                    return true;
                }
                return !uri.toString().startsWith(server+"/");
            }
            @Override public void onPageFinished(WebView view,String url){
                CookieManager.getInstance().flush();
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params){
                if(picker!=null) picker.onReceiveValue(null);
                picker=cb;
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);
                return true;
            }
        });
        web.setDownloadListener((url,ua,disposition,mime,size)->{
            if(!url.startsWith(server+"/receive/") || !url.substring(server.length()).matches("/receive/[a-f0-9]{48}"))return;
            pending=url;
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,URLUtil.guessFileName(url,disposition,mime)),2);
        });
        if(server.isEmpty()) choose(); else web.loadUrl(server+"/");
    }

    private void choose(){
        EditText field=new EditText(this);
        field.setSingleLine();
        field.setHint("https://…");
        field.setText(server);
        field.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        field.setSelectAllOnFocus(true);
        new AlertDialog.Builder(this).setTitle("Connect to Pikka")
            .setMessage("Paste the HTTPS address from your own Pikka console.")
            .setView(field).setPositiveButton("Connect",(dialog,which)->{
                String value=field.getText().toString().trim().replaceFirst("(/android)?/$","").replaceFirst("/android$","");
                if(!value.matches("https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?")){toast("Use the HTTPS address of your relay");choose();return;}
                server=value;
                getPreferences(0).edit().putString("server",server).apply();
                web.loadUrl(server+"/");
            }).setNegativeButton("Close",(dialog,which)->finish()).show();
    }

    @Override public void onBackPressed(){ choose(); }
    @Override protected void onPause(){ CookieManager.getInstance().flush();super.onPause(); }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        Uri uri=result==RESULT_OK && data!=null ? data.getData():null;
        if(uri!=null && !"content".equals(uri.getScheme()))uri=null;
        if(code==1 && picker!=null){
            picker.onReceiveValue(uri==null?null:new Uri[]{uri});
            picker=null;
        }
        if(code==2 && uri!=null && pending!=null){
            final String url=pending, cookie=CookieManager.getInstance().getCookie(url);
            final Uri target=uri;
            pending=null;
            new Thread(()->save(url,cookie,target)).start();
        }
    }

    private void save(String url,String cookie,Uri target){
        try{
            HttpsURLConnection conn=(HttpsURLConnection)new URL(url).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Cookie",cookie);
            conn.setRequestProperty("ngrok-skip-browser-warning","1");
            if(conn.getResponseCode()!=200 || !"application/octet-stream".equals(conn.getContentType())) throw new IOException();
            try(InputStream in=conn.getInputStream();OutputStream out=getContentResolver().openOutputStream(target)){
                byte[] buf=new byte[16384];
                int n,total=0;
                while((n=in.read(buf))!=-1){
                    total+=n;
                    if(total>8388608)throw new IOException();
                    out.write(buf,0,n);
                }
            }finally{conn.disconnect();}
            toast("Saved file");
        }catch(Exception e){toast("Download failed. Request the file again.");}
    }
    private void toast(String text){runOnUiThread(()->Toast.makeText(this,text,Toast.LENGTH_LONG).show());}
}
