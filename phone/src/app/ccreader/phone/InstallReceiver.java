package app.ccreader.phone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** 系统安装程序的回信：要用户确认就弹出确认窗口 */
public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (ask == null) { Updater.failed(c); return; }
            Updater.tell("confirm", 0);
            c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) Updater.tell("error", 0);   // 用户点了取消
        else if (status != PackageInstaller.STATUS_SUCCESS) Updater.failed(c);
    }
}
