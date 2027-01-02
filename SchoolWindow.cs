using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Globalization;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

class SchoolWindow : Form {
    const string Entry="https://ssn.xjtu.edu.cn/cems/index/mobile/pay";
    readonly WebView2 web = new WebView2();
    readonly Timer timer = new Timer();
    readonly string room;
    bool running,interactive;
    int generation;
    const string Query=@"(async () => {
      if(location.origin+location.pathname!=='https://ssn.xjtu.edu.cn/cems/index/mobile/pay'||window.loginUrl!=='')return;
      let answer='error';
      try {
        if(!/^[a-f0-9]{32}$/i.test(window.cid||''))throw Error();
        const params=new URLSearchParams({roomId:'ROOM_NUMBER',cid:window.cid,_:Date.now()});
        const res=await fetch('/cems/mobile/meterAccount/electricity?'+params,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
        const {code,data}=await res.json();
        if(code===500002)answer='expired';
        if(res.ok && code===0 && ['number','string'].includes(typeof data) && /^-?\d+(\.\d+)?$/.test(String(data).trim()) && Number.isFinite(Number(data)))answer=String(Number(data));
      } catch {}
      window.chrome.webview.postMessage('ROUND_ID:'+answer);
    })()";
    [STAThread] static void Main(string[] args){
        if(args.Length!=1 || !System.Text.RegularExpressions.Regex.IsMatch(args[0],@"^[1-9][0-9]{0,11}$"))return;
        Application.EnableVisualStyles();
        Application.Run(new SchoolWindow(args[0]));
    }
    SchoolWindow(string rid){
        room=rid;Text="宿舍电费 · 西安交通大学统一身份认证";Width=1024;Height=760;
        web.Dock=DockStyle.Fill;
        web.CreationProperties=new CoreWebView2CreationProperties{
            UserDataFolder=Path.Combine(Environment.CurrentDirectory,".school-webview")};
        Controls.Add(web);Shown+=Open;
        timer.Tick+=delegate{Finish("timeout");};
        FormClosing+=delegate{Finish("closed");};
    }
    void Finish(string value){
        if(!running)return;
        running=false;timer.Stop();Hide();
        Console.WriteLine(value);Console.Out.Flush();
    }
    static bool Pay(string address){
        Uri uri;
        return Uri.TryCreate(address,UriKind.Absolute,out uri) && uri.GetLeftPart(UriPartial.Path)==Entry;
    }
    async void Open(object sender,EventArgs e){
        try{
            await web.EnsureCoreWebView2Async(null);
            var core=web.CoreWebView2;
            core.Settings.IsPasswordAutosaveEnabled=false;
            core.Settings.IsGeneralAutofillEnabled=false;
            core.NewWindowRequested+=delegate(object o,CoreWebView2NewWindowRequestedEventArgs a){a.Handled=true;};
            core.NavigationStarting+=delegate(object o,CoreWebView2NavigationStartingEventArgs a){
                var uri=new Uri(a.Uri);
                if(uri.Scheme!="https"|| !uri.Host.EndsWith(".xjtu.edu.cn")){a.Cancel=true;Finish("network");return;}
                Text="宿舍电费 · "+uri.Host;
            };
            core.NavigationCompleted+=async delegate(object o,CoreWebView2NavigationCompletedEventArgs a){
                if(!running)return;
                if(!a.IsSuccess){if(a.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)Finish("network");return;}
                if(!interactive && web.Source.Host=="login.xjtu.edu.cn" && web.Source.AbsolutePath=="/cas/login"){
                    int n=generation;
                    await Task.Delay(4000);
                    if(running && n==generation && web.Source.Host=="login.xjtu.edu.cn")Finish("expired");
                    return;
                }
                if(!Pay(core.Source))return;
                try{await core.ExecuteScriptAsync(Query.Replace("ROOM_NUMBER",room).Replace("ROUND_ID",generation.ToString()));}
                catch{if(running)Finish("error");}
            };
            core.WebMessageReceived+=delegate(object o,CoreWebView2WebMessageReceivedEventArgs a){
                if(!running || !Pay(a.Source))return;
                string text;
                try{text=a.TryGetWebMessageAsString();}catch{return;}
                string prefix=generation.ToString()+":";
                if(text==null || !text.StartsWith(prefix))return;
                string value=text.Substring(prefix.Length);
                decimal amount;
                if(decimal.TryParse(value,NumberStyles.AllowDecimalPoint|NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out amount))
                    Finish("ok "+amount.ToString(CultureInfo.InvariantCulture));
                else Finish(value=="expired"?"expired":"error");
            };
            while(!IsDisposed){
                string cmd=await Task.Run(()=>Console.ReadLine());
                if(cmd==null||cmd=="quit")break;
                if(running || (cmd!="login" && cmd!="query"))continue;
                generation++;running=true;interactive=cmd=="login";
                timer.Interval=interactive?300000:45000;timer.Start();
                if(interactive){Show();Activate();}
                core.Navigate(Entry);
            }
        } catch(Exception){Console.WriteLine("startup");Console.Out.Flush();}
        if(!IsDisposed)Close();
    }
}
