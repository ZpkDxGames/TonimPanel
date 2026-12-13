// Disposable process fixture. No Minecraft implementation.
import java.net.*;
import java.io.*;
public class Fixture {
 public static void main(String[] args) throws Exception {
  if (!System.getProperty("java.class.path").equals("server.jar")) throw new IllegalStateException("relative JAR required");
  try (ServerSocket listener = new ServerSocket(Integer.parseInt(args[2]), 8, InetAddress.getByName("127.0.0.1"))) {
   System.out.println("Done (0.1s)! For help, type help");
   BufferedReader input=new BufferedReader(new InputStreamReader(System.in));
   String command;
   while ((command=input.readLine())!=null) {
    if(command.equals("stop")) return;
    if(command.equals("crash")) System.exit(42);
    if(command.equals("burst")) for(int i=0;i<10000;i++) System.out.println("[12:34:56] [Server/INFO]: §aFixture line "+i);
   }
  }
 }
}
